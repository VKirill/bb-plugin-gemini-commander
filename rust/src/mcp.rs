use std::sync::Arc;

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{Value, json};

use crate::oauth::AppState;
use crate::store::random_hex;

pub async fn mcp_handler(
    State(state): State<Arc<AppState>>,
    method: Method,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    if !state.verify_bearer(&headers) {
        let meta_url = format!("{}/.well-known/oauth-protected-resource", state.config.public_base());
        let mut resp = (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "jsonrpc": "2.0",
                "error": { "code": -32001, "message": "Unauthorized: Bearer token required" },
                "id": null
            })),
        )
            .into_response();
        if let Ok(hv) = HeaderValue::from_str(&format!("Bearer resource_metadata=\"{meta_url}\"")) {
            resp.headers_mut().insert(header::WWW_AUTHENTICATE, hv);
        }
        return resp;
    }

    // Optional upstream reverse proxy mode (like kuraneko1's supergateway proxy)
    if let Some(ref upstream) = state.config.upstream_url {
        return proxy_to_upstream(&state, upstream, method, &headers, body).await;
    }

    match method {
        Method::DELETE => StatusCode::NO_CONTENT.into_response(),
        Method::GET => {
            // Streamable HTTP optional SSE stream (keepalive)
            (
                StatusCode::METHOD_NOT_ALLOWED,
                [(header::ALLOW, "POST, DELETE")],
                "Use POST /mcp for JSON-RPC Streamable HTTP requests",
            )
                .into_response()
        }
        Method::POST => handle_jsonrpc(&state, &headers, &body).await,
        _ => StatusCode::METHOD_NOT_ALLOWED.into_response(),
    }
}

async fn handle_jsonrpc(state: &AppState, headers: &HeaderMap, body: &[u8]) -> Response {
    let Ok(req) = serde_json::from_slice::<Value>(body) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "jsonrpc": "2.0",
                "error": { "code": -32700, "message": "Parse error: invalid JSON" },
                "id": null
            })),
        )
            .into_response();
    };

    let id = req.get("id").cloned();
    let method = req.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    // JSON-RPC notifications (no id) return 202 Accepted
    if id.is_none() || method.starts_with("notifications/") {
        return StatusCode::ACCEPTED.into_response();
    }
    let id = id.unwrap();

    let session_id = headers
        .get("mcp-session-id")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("gcmd_{}", random_hex(12)));

    let payload = match method {
        "initialize" => {
            let client_ver = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or("2025-11-25");
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": client_ver,
                    "capabilities": {
                        "tools": { "listChanged": false }
                    },
                    "serverInfo": {
                        "name": "bb-gemini-commander",
                        "version": env!("CARGO_PKG_VERSION")
                    },
                    "instructions": "BB Gemini Commander: high-speed Rust Desktop Commander & BB Hub MCP gateway. Before creating or editing projects, call `bb_get_instructions` to load global BB & workspace rules and call `bb_skills_list` / `bb_skill_read` to pull relevant skills from the BB Hub. Use `bb_projects_list` and `bb_threads` to inspect or spawn BB threads, and `mcphub_search` / `mcphub_call` for external services."
                }
            })
        }
        "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
        "tools/list" => {
            let tools = state.tools.tool_definitions();
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "tools": tools }
            })
        }
        "tools/call" => {
            let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            let (is_err, text) = state.tools.call_tool(name, &args).await;
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "content": [{ "type": "text", "text": text }],
                    "isError": is_err
                }
            })
        }
        "resources/list" => json!({ "jsonrpc": "2.0", "id": id, "result": { "resources": [] } }),
        "prompts/list" => json!({ "jsonrpc": "2.0", "id": id, "result": { "prompts": [] } }),
        _ => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Method not found: {method}") }
        }),
    };

    let mut resp = (StatusCode::OK, Json(payload)).into_response();
    if let Ok(hv) = HeaderValue::from_str(&session_id) {
        resp.headers_mut().insert("Mcp-Session-Id", hv);
    }
    resp
}

async fn proxy_to_upstream(
    state: &AppState,
    upstream: &str,
    method: Method,
    headers: &HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let req_method = reqwest::Method::from_bytes(method.as_str().as_bytes()).unwrap_or(reqwest::Method::POST);
    let mut builder = state.proxy_http.request(req_method, upstream).body(body.to_vec());

    // Forward safe headers (NEVER forward Cookie or Authorization!)
    for (name, val) in headers {
        let lower = name.as_str().to_ascii_lowercase();
        if matches!(lower.as_str(), "content-type" | "accept" | "mcp-session-id" | "mcp-protocol-version") {
            if let Ok(s) = val.to_str() {
                builder = builder.header(name.as_str(), s);
            }
        }
    }

    match builder.send().await {
        Ok(up) => {
            let status = StatusCode::from_u16(up.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
            let mut resp_builder = Response::builder().status(status);
            for (k, v) in up.headers() {
                let lower = k.as_str().to_ascii_lowercase();
                if matches!(lower.as_str(), "content-type" | "mcp-session-id" | "cache-control") {
                    if let Ok(hv) = HeaderValue::from_bytes(v.as_bytes()) {
                        resp_builder = resp_builder.header(k.as_str(), hv);
                    }
                }
            }
            let stream = up.bytes_stream();
            resp_builder
                .body(Body::from_stream(stream))
                .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({
                "jsonrpc": "2.0",
                "error": { "code": -32000, "message": format!("Upstream MCP error: {e}") },
                "id": null
            })),
        )
            .into_response(),
    }
}
