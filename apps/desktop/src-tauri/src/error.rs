use serde::Serialize;
use thiserror::Error;

/// Structured IPC error returned by all Tauri commands and core services.
#[derive(Debug, Error, Clone)]
pub enum AppError {
    #[error("Database error: {0}")]
    Database(String),

    #[error("Migration error: {0}")]
    Migration(String),

    #[error("Validation error: {0}")]
    Validation(String),

    #[error("Resource not found: {0}")]
    NotFound(String),

    #[error("Unauthorized: {0}")]
    Unauthorized(String),

    #[error("Forbidden: {0}")]
    Forbidden(String),

    #[error("{message}")]
    AccountLocked {
        locked_until: String,
        message: String,
    },

    #[error("Conflict: {0}")]
    Conflict(String),

    #[error("Cryptography error: {0}")]
    Crypto(String),

    #[error("Printer error: {0}")]
    Printer(String),

    #[error("Backup error: {0}")]
    Backup(String),

    #[error("Sync error: {0}")]
    Sync(String),

    #[error("I/O error: {0}")]
    Io(String),

    #[error("Internal error: {0}")]
    Internal(String),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SerializedError {
    code: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    locked_until: Option<String>,
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Database(_) => "DATABASE_ERROR",
            Self::Migration(_) => "MIGRATION_ERROR",
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::NotFound(_) => "NOT_FOUND",
            Self::Unauthorized(_) => "UNAUTHORIZED",
            Self::Forbidden(_) => "FORBIDDEN",
            Self::AccountLocked { .. } => "ACCOUNT_LOCKED",
            Self::Conflict(_) => "CONFLICT",
            Self::Crypto(_) => "CRYPTO_ERROR",
            Self::Printer(_) => "PRINTER_ERROR",
            Self::Backup(_) => "BACKUP_ERROR",
            Self::Sync(_) => "SYNC_ERROR",
            Self::Io(_) => "IO_ERROR",
            Self::Internal(_) => "INTERNAL_ERROR",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        let locked_until = match self {
            Self::AccountLocked { locked_until, .. } => Some(locked_until.clone()),
            _ => None,
        };
        let payload = SerializedError {
            code: self.code(),
            message: self.to_string(),
            locked_until,
        };
        payload.serialize(serializer)
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(err: rusqlite::Error) -> Self {
        Self::Database(err.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::Validation(format!("JSON error: {err}"))
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err.to_string())
    }
}

impl From<reqwest::Error> for AppError {
    fn from(err: reqwest::Error) -> Self {
        Self::Sync(err.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
