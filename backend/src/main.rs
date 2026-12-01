mod api;
mod backup;
mod store;

use axum::http::{HeaderValue, Method, header};
use std::{env, error::Error, net::SocketAddr};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    services::ServeDir,
    set_header::SetResponseHeaderLayer,
};

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    let db_path = env::var("DB_PATH").unwrap_or_else(|_| "filament.sqlite3".into());
    match env::args().skip(1).collect::<Vec<_>>().as_slice() {
        [] => {}
        [flag, destination] if flag == "--backup" => {
            backup::copy(&db_path, destination)?;
            return Ok(());
        }
        _ => return Err("Usage: filament-tracker [--backup DESTINATION]".into()),
    }
    let bind: SocketAddr = env::var("BIND_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:8080".into())
        .parse()?;
    let state = store::State::open(
        &db_path,
        env_count("SESSION_TTL_SECONDS", 43_200)?,
        env_count("AUTH_ATTEMPTS_PER_MINUTE", 12)?,
    )?;
    let mut router = api::router(state);
    if let Ok(dir) = env::var("STATIC_DIR") {
        router = router.fallback_service(ServeDir::new(dir));
    }
    if let Ok(origins) = env::var("CORS_ORIGINS") {
        let origins = origins
            .split(',')
            .map(|origin| origin.trim().parse::<HeaderValue>())
            .collect::<Result<Vec<_>, _>>()?;
        if origins.iter().any(|origin| origin == "*") {
            return Err("CORS_ORIGINS requires explicit origins".into());
        }
        router = router.layer(
            CorsLayer::new()
                .allow_origin(AllowOrigin::list(origins))
                .allow_methods([Method::GET, Method::PUT, Method::POST, Method::DELETE])
                .allow_headers([
                    header::AUTHORIZATION,
                    header::CONTENT_TYPE,
                    header::IF_MATCH,
                ])
                .expose_headers([header::ETAG]),
        );
    }
    let router = router
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::REFERRER_POLICY,
            HeaderValue::from_static("no-referrer"),
        ));
    let listener = tokio::net::TcpListener::bind(bind).await?;
    eprintln!("Filament Tracker listening on {}", listener.local_addr()?);
    axum::serve(
        listener,
        router.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}

fn env_count(key: &str, default: u32) -> Result<u32, Box<dyn Error>> {
    let value = env::var(key).map_or(Ok(default), |value| value.parse::<u32>())?;
    if value == 0 {
        return Err(format!("{key} must be positive").into());
    }
    Ok(value)
}
