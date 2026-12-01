use serde::ser::SerializeMap;
use serde::{Deserialize, Serialize, Serializer};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiErrorPayload {
    pub code: String,
    pub message: String,
    pub details: serde_json::Value,
}

#[derive(Debug, Clone)]
pub enum JSendResponse<T> {
    Success {
        data: T,
        message: Option<String>,
    },
    Error {
        error: ApiErrorPayload,
    },
}

impl<T> JSendResponse<T> {
    pub fn ok(data: T) -> Self {
        Self::Success {
            data,
            message: None,
        }
    }

    pub fn ok_with_message(data: T, message: impl Into<String>) -> Self {
        Self::Success {
            data,
            message: Some(message.into()),
        }
    }

    pub fn err(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self::Error {
            error: ApiErrorPayload {
                code: code.into(),
                message: message.into(),
                details: serde_json::Value::Null,
            },
        }
    }

    pub fn err_with_details(
        code: impl Into<String>,
        message: impl Into<String>,
        details: serde_json::Value,
    ) -> Self {
        Self::Error {
            error: ApiErrorPayload {
                code: code.into(),
                message: message.into(),
                details,
            },
        }
    }
}

impl<T: Serialize> Serialize for JSendResponse<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Success { data, message } => {
                let field_count = if message.is_some() { 3 } else { 2 };
                let mut map = serializer.serialize_map(Some(field_count))?;
                map.serialize_entry("success", &true)?;
                map.serialize_entry("data", data)?;
                if let Some(msg) = message {
                    map.serialize_entry("message", msg)?;
                }
                map.end()
            }
            Self::Error { error } => {
                let mut map = serializer.serialize_map(Some(2))?;
                map.serialize_entry("success", &false)?;
                map.serialize_entry("error", error)?;
                map.end()
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_success_and_error_envelopes_per_jsend_spec() {
        let ok_resp: JSendResponse<Option<u32>> = JSendResponse::ok(None);
        let ok_json = serde_json::to_value(&ok_resp).expect("serialize ok");
        assert_eq!(ok_json["success"], serde_json::Value::Bool(true));
        assert!(ok_json.get("data").is_some());
        assert!(ok_json["data"].is_null());

        let err_resp: JSendResponse<()> = JSendResponse::err("INVALID_INPUT", "Dữ liệu không hợp lệ");
        let err_json = serde_json::to_value(&err_resp).expect("serialize err");
        assert_eq!(err_json["success"], serde_json::Value::Bool(false));
        assert_eq!(err_json["error"]["code"], "INVALID_INPUT");
        assert!(err_json["error"]["details"].is_null());
    }
}
