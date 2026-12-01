# Development Keycloak realm

Imported by the `keycloak` service in `compose.yaml` (`pnpm dev:up`). **Local development and
end-to-end tests only**: the client secret and the user's password below are fixtures, published
in this repository, and are never used anywhere else.

| What            | Value                                                 |
| --------------- | ----------------------------------------------------- |
| Issuer          | `http://localhost:58180/realms/agency-os`             |
| Console client  | `agency-os-console` / `console-dev-secret-local-only` |
| User            | `e2e-owner` / `e2e-password-local-only`               |
| User id (`sub`) | `e2e00000-0000-4000-8000-000000000001`                |

It differs from the stage 0 realm (`infra/internal/keycloak-setup.sh`) on purpose: no OTP and a
lenient lockout, so tests can sign in unattended. The admin console is at
http://localhost:58180/admin (user `admin`, password `admin-local-only`).
