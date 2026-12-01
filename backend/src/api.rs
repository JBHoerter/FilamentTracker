use crate::store::{Pending, State, Store, Suite, now, random_id, token_hash};
use axum::{
    Json, Router,
    extract::{ConnectInfo, DefaultBodyLimit, FromRequest, Request, State as AppState},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as BASE64};
use opaque_ke::{
    CredentialFinalization, CredentialRequest, RegistrationRequest, RegistrationUpload,
    ServerLogin, ServerLoginParameters, ServerRegistration,
};
use rand::rngs::OsRng;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::json;
use std::{net::SocketAddr, sync::MutexGuard};
use tower_http::set_header::SetResponseHeaderLayer;

const MAX_CIPHERTEXT: usize = 4 * 1024 * 1024;
const MAX_VERSION: i64 = 9_007_199_254_740_991;
const VENDORS: &str = include_str!("../../registry/vendors.json");
const VENDORS_SCHEMA: &str = include_str!("../../registry/vendors.schema.json");
const OPENAPI: &str = include_str!("../../docs/api/openapi.json");

pub type Result<T> = std::result::Result<T, ApiError>;

#[derive(Debug)]
pub struct ApiError(StatusCode, &'static str, &'static str);

impl ApiError {
    fn bad(message: &'static str) -> Self {
        Self(StatusCode::BAD_REQUEST, "invalid_request", message)
    }

    pub fn unauthorized() -> Self {
        Self(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "Invalid credentials, session, or challenge",
        )
    }

    pub fn limited() -> Self {
        Self(
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limited",
            "Too many attempts; try again in a minute",
        )
    }

    fn conflict() -> Self {
        Self(
            StatusCode::CONFLICT,
            "version_conflict",
            "Vault changed; fetch the latest version",
        )
    }

    fn internal() -> Self {
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "The server could not complete the request",
        )
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(_: rusqlite::Error) -> Self {
        Self::internal()
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut response = (
            self.0,
            Json(json!({"error": {"code": self.1, "message": self.2}})),
        )
            .into_response();
        if self.0 == StatusCode::TOO_MANY_REQUESTS {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from_static("60"));
        }
        if self.0 == StatusCode::UNAUTHORIZED {
            response
                .headers_mut()
                .insert(header::WWW_AUTHENTICATE, HeaderValue::from_static("Bearer"));
        }
        response
    }
}

struct Body<T>(T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for Body<T> {
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self> {
        Json::<T>::from_request(req, state)
            .await
            .map(|Json(data)| Self(data))
            .map_err(|error| {
                if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
                    ApiError(
                        error.status(),
                        "payload_too_large",
                        "Request exceeds the size limit",
                    )
                } else if error.status() == StatusCode::UNSUPPORTED_MEDIA_TYPE {
                    ApiError(
                        error.status(),
                        "unsupported_media_type",
                        "Expected application/json",
                    )
                } else {
                    ApiError::bad("Request body does not match the expected JSON")
                }
            })
    }
}

pub fn router(state: State) -> Router {
    let api = Router::new()
        .route("/health", get(|| async { Json(json!({"status": "ok"})) }))
        .route(
            "/vendors",
            get(|| async { ([(header::CONTENT_TYPE, "application/json")], VENDORS) }),
        )
        .route(
            "/openapi.json",
            get(|| async { ([(header::CONTENT_TYPE, "application/json")], OPENAPI) }),
        )
        .route(
            "/vendors.schema.json",
            get(|| async { ([(header::CONTENT_TYPE, "application/json")], VENDORS_SCHEMA) }),
        )
        .route("/auth/register/start", post(register_start))
        .route("/auth/register/finish", post(register_finish))
        .route("/auth/login/start", post(login_start))
        .route("/auth/login/finish", post(login_finish))
        .route("/auth/logout", post(logout))
        .route("/auth/sessions/revoke", post(revoke))
        .route("/account", get(account).delete(delete_account))
        .route("/account/password/start", post(password_start))
        .route("/account/password/finish", post(password_finish))
        .route("/vault", get(get_vault).put(put_vault))
        .method_not_allowed_fallback(|| async {
            ApiError(
                StatusCode::METHOD_NOT_ALLOWED,
                "method_not_allowed",
                "Method not allowed",
            )
        })
        .fallback(|| async {
            ApiError(StatusCode::NOT_FOUND, "not_found", "API endpoint not found")
        })
        .layer(DefaultBodyLimit::max(6 * 1024 * 1024))
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store"),
        ))
        .with_state(state);
    Router::new().nest("/api/v1", api)
}

#[derive(Deserialize)]
struct Start {
    username: String,
    request: String,
}

#[derive(Deserialize)]
struct PasswordStart {
    request: String,
}

#[derive(Deserialize)]
struct RegisterFinish {
    challenge: String,
    record: String,
    wrapped_dek: Envelope,
    vault: Envelope,
}

#[derive(Deserialize)]
struct LoginFinish {
    challenge: String,
    finalization: String,
}

#[derive(Deserialize)]
struct PasswordFinish {
    challenge: String,
    record: String,
    key_version: i64,
    wrapped_dek: Envelope,
}

#[derive(Deserialize)]
struct PutVault {
    version: i64,
    vault: Envelope,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    format_version: u8,
    nonce: String,
    ciphertext: String,
}

impl Envelope {
    fn encode(self, key: bool) -> Result<String> {
        if self.format_version != 1 || BASE64.decode(&self.nonce).map_or(0, |v| v.len()) != 12 {
            return Err(ApiError::bad("Invalid encryption format or nonce"));
        }
        let size = BASE64
            .decode(&self.ciphertext)
            .map_err(|_| ApiError::bad("Invalid ciphertext"))?
            .len();
        if (key && size != 48) || (!key && !(16..=MAX_CIPHERTEXT).contains(&size)) {
            return Err(ApiError::bad("Invalid ciphertext size"));
        }
        serde_json::to_string(&self).map_err(|_| ApiError::internal())
    }
}

fn lock(state: &State) -> Result<MutexGuard<'_, Store>> {
    state.0.lock().map_err(|_| ApiError::internal())
}

fn bearer(headers: &HeaderMap) -> Result<&str> {
    let (scheme, token) = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split_once(' '))
        .ok_or_else(ApiError::unauthorized)?;
    if !scheme.eq_ignore_ascii_case("Bearer") || token.len() != 43 {
        return Err(ApiError::unauthorized());
    }
    Ok(token)
}

fn username(name: String) -> Result<String> {
    if !(3..=32).contains(&name.len())
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
    {
        return Err(ApiError::bad(
            "Username must be 3–32 ASCII letters, digits, dots, underscores or hyphens",
        ));
    }
    Ok(name.to_ascii_lowercase())
}

fn protocol_bytes(message: &str) -> Result<Vec<u8>> {
    if message.len() > 2048 {
        return Err(ApiError::bad("Invalid OPAQUE message"));
    }
    BASE64
        .decode(message)
        .map_err(|_| ApiError::bad("Invalid OPAQUE message"))
}

fn registration_response(store: &Store, username: &str, message: &str) -> Result<String> {
    let request = RegistrationRequest::<Suite>::deserialize(&protocol_bytes(message)?)
        .map_err(|_| ApiError::bad("Invalid OPAQUE registration request"))?;
    let response = ServerRegistration::start(&store.setup, request, username.as_bytes())
        .map_err(|_| ApiError::bad("Invalid OPAQUE registration request"))?;
    Ok(BASE64.encode(response.message.serialize()))
}

fn registration_record(message: &str) -> Result<Vec<u8>> {
    let upload = RegistrationUpload::<Suite>::deserialize(&protocol_bytes(message)?)
        .map_err(|_| ApiError::bad("Invalid OPAQUE registration record"))?;
    Ok(ServerRegistration::finish(upload).serialize().to_vec())
}

async fn register_start(
    AppState(state): AppState<State>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Body(input): Body<Start>,
) -> Result<Json<serde_json::Value>> {
    let username = username(input.username)?;
    let mut store = lock(&state)?;
    store.rate_limit(format!("register:{}", peer.ip()))?;
    let response = registration_response(&store, &username, &input.request)?;
    let id = random_id();
    let challenge = store.add_pending(Pending::Register {
        username,
        id: id.clone(),
    })?;
    Ok(Json(
        json!({"challenge": challenge, "response": response, "id": id}),
    ))
}

async fn register_finish(
    AppState(state): AppState<State>,
    Body(input): Body<RegisterFinish>,
) -> Result<StatusCode> {
    let mut store = lock(&state)?;
    let Pending::Register { username, id } = store.take_pending(&input.challenge)? else {
        return Err(ApiError::unauthorized());
    };
    let record = registration_record(&input.record)?;
    let wrapped = input.wrapped_dek.encode(true)?;
    let vault = input.vault.encode(false)?;
    let rows = store.db.execute(
        "INSERT INTO accounts VALUES (?, ?, ?, 1, ?, 1, ?) ON CONFLICT(username) DO NOTHING",
        params![id, username, record, wrapped, vault],
    )?;
    if rows == 0 {
        return Err(ApiError(
            StatusCode::CONFLICT,
            "username_unavailable",
            "Username is unavailable",
        ));
    }
    Ok(StatusCode::CREATED)
}

async fn login_start(
    AppState(state): AppState<State>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Body(input): Body<Start>,
) -> Result<Json<serde_json::Value>> {
    let username = username(input.username)?;
    let mut store = lock(&state)?;
    store.rate_limit(format!("login:{}", peer.ip()))?;
    store.rate_limit(format!("username:{username}"))?;
    let entry: Option<(String, Vec<u8>, i64)> = store
        .db
        .query_row(
            "SELECT id, record, key_version FROM accounts WHERE username = ?",
            [&username],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    let (id, record, epoch) = match entry {
        Some((id, record, epoch)) => (
            Some(id),
            Some(
                ServerRegistration::<Suite>::deserialize(&record)
                    .map_err(|_| ApiError::internal())?,
            ),
            epoch,
        ),
        None => (None, None, 0),
    };
    let request = CredentialRequest::deserialize(&protocol_bytes(&input.request)?)
        .map_err(|_| ApiError::bad("Invalid OPAQUE login request"))?;
    let login = ServerLogin::start(
        &mut OsRng,
        &store.setup,
        record,
        request,
        username.as_bytes(),
        ServerLoginParameters::default(),
    )
    .map_err(|_| ApiError::bad("Invalid OPAQUE login request"))?;
    let challenge = store.add_pending(Pending::Login {
        id,
        epoch,
        login: Box::new(login.state),
    })?;
    Ok(Json(
        json!({"challenge": challenge, "response": BASE64.encode(login.message.serialize())}),
    ))
}

async fn login_finish(
    AppState(state): AppState<State>,
    Body(input): Body<LoginFinish>,
) -> Result<Json<serde_json::Value>> {
    let mut store = lock(&state)?;
    let Pending::Login { id, epoch, login } = store.take_pending(&input.challenge)? else {
        return Err(ApiError::unauthorized());
    };
    let finalization = CredentialFinalization::deserialize(&protocol_bytes(&input.finalization)?)
        .map_err(|_| ApiError::unauthorized())?;
    login
        .finish(finalization, ServerLoginParameters::default())
        .map_err(|_| ApiError::unauthorized())?;
    let id = id.ok_or_else(ApiError::unauthorized)?;
    let token = random_id();
    let now = now();
    let expires_at = now + store.ttl;
    store
        .db
        .execute("DELETE FROM sessions WHERE expires_at <= ?", [now])?;
    let rows = store.db.execute(
        "INSERT INTO sessions SELECT ?, id, ? FROM accounts WHERE id = ? AND key_version = ?",
        params![token_hash(&token)?, expires_at, id, epoch],
    )?;
    if rows != 1 {
        return Err(ApiError::unauthorized());
    }
    Ok(Json(json!({"token": token, "expires_at": expires_at})))
}

async fn account(
    AppState(state): AppState<State>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>> {
    let store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    Ok(Json(
        json!({"id": account.id, "username": account.username}),
    ))
}

async fn logout(AppState(state): AppState<State>, headers: HeaderMap) -> Result<StatusCode> {
    let store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    store.db.execute(
        "DELETE FROM sessions WHERE token_hash = ?",
        [account.session],
    )?;
    Ok(StatusCode::NO_CONTENT)
}

async fn revoke(AppState(state): AppState<State>, headers: HeaderMap) -> Result<StatusCode> {
    let store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    store.db.execute(
        "DELETE FROM sessions WHERE account_id = ? AND token_hash != ?",
        params![account.id, account.session],
    )?;
    Ok(StatusCode::NO_CONTENT)
}

async fn delete_account(
    AppState(state): AppState<State>,
    headers: HeaderMap,
) -> Result<StatusCode> {
    let store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    store
        .db
        .execute("DELETE FROM accounts WHERE id = ?", [account.id])?;
    Ok(StatusCode::NO_CONTENT)
}

async fn password_start(
    AppState(state): AppState<State>,
    headers: HeaderMap,
    Body(input): Body<PasswordStart>,
) -> Result<Json<serde_json::Value>> {
    let mut store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    store.rate_limit(format!("password:{}", account.id))?;
    let response = registration_response(&store, &account.username, &input.request)?;
    let challenge = store.add_pending(Pending::Password {
        id: account.id,
        session: account.session,
    })?;
    Ok(Json(json!({"challenge": challenge, "response": response})))
}

async fn password_finish(
    AppState(state): AppState<State>,
    headers: HeaderMap,
    Body(input): Body<PasswordFinish>,
) -> Result<StatusCode> {
    let mut store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    let Pending::Password { id, session } = store.take_pending(&input.challenge)? else {
        return Err(ApiError::unauthorized());
    };
    if account.id != id || account.session != session {
        return Err(ApiError::unauthorized());
    }
    if !(2..=MAX_VERSION).contains(&input.key_version) {
        return Err(ApiError::bad("Invalid key version"));
    }
    let record = registration_record(&input.record)?;
    let wrapped = input.wrapped_dek.encode(true)?;
    let tx = store.db.transaction()?;
    let rows = tx.execute(
        "UPDATE accounts SET record = ?, wrapped_dek = ?, key_version = ? WHERE id = ? AND key_version = ?",
        params![record, wrapped, input.key_version, id, input.key_version - 1],
    )?;
    if rows != 1 {
        return Err(ApiError::conflict());
    }
    tx.execute("DELETE FROM sessions WHERE account_id = ?", [id])?;
    tx.commit()?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_vault(AppState(state): AppState<State>, headers: HeaderMap) -> Result<Response> {
    let store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    let (version, key_version, wrapped, vault): (i64, i64, String, String) = store.db.query_row(
        "SELECT version, key_version, wrapped_dek, vault FROM accounts WHERE id = ?",
        [&account.id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let wrapped_dek =
        serde_json::from_str::<Envelope>(&wrapped).map_err(|_| ApiError::internal())?;
    let vault = serde_json::from_str::<Envelope>(&vault).map_err(|_| ApiError::internal())?;
    Ok(([(header::ETAG, format!("\"{version}\""))], Json(json!({
        "version": version, "key_version": key_version, "wrapped_dek": wrapped_dek, "vault": vault
    }))).into_response())
}

async fn put_vault(
    AppState(state): AppState<State>,
    headers: HeaderMap,
    Body(input): Body<PutVault>,
) -> Result<Response> {
    let store = lock(&state)?;
    let account = store.authenticate(bearer(&headers)?)?;
    if !(2..=MAX_VERSION).contains(&input.version) {
        return Err(ApiError::bad("Invalid target version"));
    }
    let previous = input.version - 1;
    if headers
        .get(header::IF_MATCH)
        .is_some_and(|tag| tag != format!("\"{previous}\"").as_str())
    {
        return Err(ApiError::conflict());
    }
    let vault = input.vault.encode(false)?;
    let rows = store.db.execute(
        "UPDATE accounts SET version = ?, vault = ? WHERE id = ? AND version = ?",
        params![input.version, vault, account.id, previous],
    )?;
    if rows != 1 {
        return Err(ApiError::conflict());
    }
    Ok((
        [(header::ETAG, format!("\"{}\"", input.version))],
        Json(json!({"version": input.version})),
    )
        .into_response())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::Body;
    use tower::ServiceExt;

    #[tokio::test]
    async fn headless_routes_and_authentication() {
        let app = router(State::open(":memory:", 600, 10).unwrap());
        for (path, status) in [
            ("/api/v1/health", StatusCode::OK),
            ("/api/v1/vendors", StatusCode::OK),
            ("/api/v1/vendors.schema.json", StatusCode::OK),
            ("/api/v1/openapi.json", StatusCode::OK),
            ("/api/v1/vault", StatusCode::UNAUTHORIZED),
            ("/api/v1/account", StatusCode::UNAUTHORIZED),
            ("/api/v1/missing", StatusCode::NOT_FOUND),
        ] {
            let request = Request::builder().uri(path).body(Body::empty()).unwrap();
            let result = app.clone().oneshot(request).await.unwrap();
            assert_eq!(result.status(), status, "{path}");
            assert_eq!(result.headers()[header::CACHE_CONTROL], "no-store");
        }
    }
}
