use std::fmt;

use motion_sdk_render::RenderError;

#[derive(Debug)]
pub enum ExportError {
    Render(RenderError),
    Io(std::io::Error),
    /// The encoder failed.
    Encode(String),
    /// The export settings cannot be produced.
    Invalid(String),
    /// Not available in this build.
    Unsupported(String),
}

impl fmt::Display for ExportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ExportError::Render(e) => write!(f, "render: {e}"),
            ExportError::Io(e) => write!(f, "io: {e}"),
            ExportError::Encode(e) => write!(f, "encode: {e}"),
            ExportError::Invalid(e) => write!(f, "{e}"),
            ExportError::Unsupported(e) => write!(f, "{e} is not supported in this build"),
        }
    }
}

impl std::error::Error for ExportError {}

impl From<RenderError> for ExportError {
    fn from(e: RenderError) -> Self {
        ExportError::Render(e)
    }
}

impl From<std::io::Error> for ExportError {
    fn from(e: std::io::Error) -> Self {
        ExportError::Io(e)
    }
}
