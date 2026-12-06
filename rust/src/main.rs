mod config;
mod mcp;
mod oauth;
mod selftest;
mod store;
mod tools;

use std::net::SocketAddr;
use std::path::PathBuf;

use axum::Router;
use axum::routing::{any, get, post};
use clap::{Parser, Subcommand};

use crate::config::Config;
use crate::oauth::AppState;

#[derive(Parser)]
#[command(name = "bb-gemini-mcp", version, about = "Rust OAuth 2.1 + Desktop Commander MCP gateway for BB & Gemini")]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Start the OAuth 2.1 + Streamable HTTP MCP server
    Serve {
        #[arg(long, env = "MCP_PROXY_HOST", default_value = "127.0.0.1")]
        host: String,
        #[arg(long, env = "MCP_PROXY_PORT", default_value_t = 8025)]
        port: u16,
        #[arg(long, env = "MCP_PUBLIC_HOST", default_value = "127.0.0.1:8025")]
        public_host: String,
        #[arg(long, env = "MCP_PROXY_CONF")]
        conf_dir: Option<PathBuf>,
        #[arg(long, env = "MCP_ACCESS_TTL", default_value_t = 30 * 86400)]
        access_ttl: u64,
        #[arg(long, env = "MCP_REFRESH_TTL", default_value_t = 0)]
        refresh_ttl: u64,
        #[arg(long, env = "MCP_REFRESH_ROTATE", default_value_t = false)]
        refresh_rotate: bool,
        #[arg(long, env = "MCP_OWNER_COOKIE_TTL", default_value_t = 30 * 86400)]
        owner_cookie_ttl: u64,
        #[arg(long, env = "MCP_TRUSTED_REDIRECT_HOSTS", default_value = "oauth-redirect.googleusercontent.com,gemini.google.com")]
        trusted_redirect_hosts: String,
        #[arg(long, env = "MCP_ALLOWED_DIRS", default_value = "")]
        allowed_dirs: String,
        #[arg(long, env = "MCP_UPSTREAM_URL")]
        upstream_url: Option<String>,
        #[arg(long, env = "MCPHUB_URL")]
        mcphub_url: Option<String>,
        #[arg(long, env = "MCPHUB_API_KEY")]
        mcphub_api_key: Option<String>,
    },
    /// Run full empirical OAuth 2.1 + MCP E2E self-test against a running instance
    SelfTest {
        #[arg(default_value = "http://127.0.0.1:8025")]
        base_url: String,
        #[arg(long, env = "MCP_PROXY_CONF")]
        conf_dir: Option<PathBuf>,
    },
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    match cli.command {
        Commands::Serve {
            host,
            port,
            public_host,
            conf_dir,
            access_ttl,
            refresh_ttl,
            refresh_rotate,
            owner_cookie_ttl,
            trusted_redirect_hosts,
            allowed_dirs,
            upstream_url,
            mcphub_url,
            mcphub_api_key,
        } => {
            let cfg = Config {
                listen_host: host.clone(),
                listen_port: port,
                public_host,
                conf_dir: conf_dir.unwrap_or_else(Config::default_conf_dir),
                access_ttl_secs: access_ttl,
                refresh_ttl_secs: refresh_ttl,
                refresh_rotate,
                owner_cookie_ttl_secs: owner_cookie_ttl,
                code_ttl_secs: 600,
                csrf_ttl_secs: 900,
                trusted_redirect_hosts: Config::parse_trusted_hosts(&trusted_redirect_hosts),
                auth_fail_window_secs: 300,
                auth_fail_max: 5,
                dcr_window_secs: 3600,
                dcr_max_per_window: 30,
                dcr_max_clients: 200,
                allowed_dirs: Config::parse_allowed_dirs(&allowed_dirs),
                upstream_url: upstream_url.filter(|s| !s.trim().is_empty()),
                mcphub_url: mcphub_url.filter(|s| !s.trim().is_empty()),
                mcphub_api_key: mcphub_api_key.filter(|s| !s.trim().is_empty()),
            };

            let state = AppState::new(cfg.clone()).unwrap_or_else(|e| {
                eprintln!("[bb-gemini-mcp] fatal init error: {e}");
                std::process::exit(1);
            });

            let app = Router::new()
                .route("/healthz", get(oauth::healthz))
                .route("/.well-known/oauth-protected-resource", get(oauth::well_known_protected_resource))
                .route("/.well-known/oauth-protected-resource/mcp", get(oauth::well_known_protected_resource))
                .route("/.well-known/oauth-authorization-server", get(oauth::well_known_authorization_server))
                .route("/oauth/register", post(oauth::oauth_register))
                .route("/oauth/authorize", get(oauth::oauth_authorize_get).post(oauth::oauth_authorize_post))
                .route("/oauth/token", post(oauth::oauth_token))
                .route("/mcp", any(mcp::mcp_handler))
                .route("/api/status", get(oauth::api_status))
                .route("/api/clients", get(oauth::api_clients))
                .route("/api/revoke", post(oauth::api_revoke))
                .route("/api/rotate-owner-code", post(oauth::api_rotate_owner_code))
                .with_state(state);

            let addr: SocketAddr = format!("{host}:{port}").parse().unwrap_or_else(|e| {
                eprintln!("[bb-gemini-mcp] invalid bind address {host}:{port}: {e}");
                std::process::exit(1);
            });
            let listener = tokio::net::TcpListener::bind(addr).await.unwrap_or_else(|e| {
                eprintln!("[bb-gemini-mcp] bind failed on {addr}: {e}");
                std::process::exit(1);
            });
            eprintln!(
                "[bb-gemini-mcp] v{} listening on http://{} | public={} | conf={}",
                env!("CARGO_PKG_VERSION"),
                addr,
                cfg.resource_url(),
                cfg.conf_dir.display()
            );
            axum::serve(listener, app)
                .with_graceful_shutdown(shutdown_signal())
                .await
                .unwrap_or_else(|e| {
                    eprintln!("[bb-gemini-mcp] server error: {e}");
                    std::process::exit(1);
                });
        }
        Commands::SelfTest { base_url, conf_dir } => {
            let report = selftest::run_self_test(
                &base_url,
                conf_dir.unwrap_or_else(Config::default_conf_dir),
            )
            .await;
            println!("{}", serde_json::to_string_pretty(&report).unwrap());
            if !report.ok {
                std::process::exit(1);
            }
        }
    }
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            sig.recv().await;
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
}
