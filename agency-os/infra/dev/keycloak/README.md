# Development Keycloak realm

Imported by the `keycloak` service in `compose.yaml` (`pnpm dev:up`). **Local development and
end-to-end tests only**: the client secret and the user's password below are fixtures, published
in this repository, and are never used anywhere else.

| What            | Value                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Issuer          | `http://localhost:58180/realms/agency-os`                                                                                       |
| Console client  | `agency-os-console` / `console-dev-secret-local-only`                                                                           |
| User            | `e2e-owner` / `e2e-password-local-only`                                                                                         |
| User id (`sub`) | `e2e00000-0000-4000-8000-000000000001`                                                                                          |
| Client user     | `e2e-client` / `e2e-password-local-only`                                                                                        |
| Client `sub`    | `e2e00000-0000-4000-8000-000000000002`                                                                                          |
| Provisioner     | `agency-os-provisioner` / `provisioner-dev-secret-local-only` (service account, realm-management `manage-users` only, ADR 0048) |

`apps/console/e2e/prepare.ts` makes `e2e-owner` the agency owner of the `e2e` tenant and
`e2e-client` its `client_approver`, so the end-to-end tests cover both the console and the Client
Portal (ADR 0039).

It differs from the stage 0 realm (`infra/internal/keycloak-setup.sh`) on purpose: no OTP and a
lenient lockout, so tests can sign in unattended. The admin console is at
http://localhost:58180/admin (user `admin`, password `admin-local-only`).

The realm uses the `agency-os` login theme (ADR 0059), mounted from `infra/keycloak/themes/` by
`compose.yaml`, with Thai as the default language. Development mode does not cache themes, so an
edit shows on the next page load.
