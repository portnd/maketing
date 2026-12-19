# 0059. Our own sign-in pages: a Keycloak login theme in the screening-room look

- **Status:** Accepted
- **Date:** 2026-12-19
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ADR [0026](0026-stage-1-platform-on-digitalocean-with-self-hosted-keycloak.md),
  [0027](0027-ops-console-as-a-nextjs-backend-for-frontend.md), [0039](0039-client-portal.md),
  [0057](0057-the-screening-room.md)

## Context

Every client and every team member meets Agency OS first on Keycloak's sign-in page. It was
Keycloak's stock page: English only, Keycloak's own look, the realm's display name as a heading.
After it, the console and the portal are Thai and dark (ADR 0057). A client's first minute was a
foreign-looking form, then a different product.

The founder asked for a sign-in page that is beautiful and modern. Stage 0 also asks every new
account to set a new password and an authenticator at first sign-in, so those pages are part of the
first impression as much as the password form.

## Decision

1. **A Keycloak login theme of our own**, `agency-os`, in `infra/keycloak/themes/agency-os/login/`.
   It extends Keycloak's `base` theme and replaces only the page frame (`template.ftl`), the styles
   and some wording. Every sign-in page (password, one-time code, authenticator set-up, new
   password, errors, sign-out) keeps Keycloak's own form logic and security behaviour and wears the
   same look through the class hooks in `theme.properties`. The fields keep their ids (`username`,
   `password`, `kc-login`), so password managers and the end-to-end tests work unchanged.
2. **The screening-room look (ADR 0057):** always dark, a warm projector light and film grain, the
   brightest thing on the page is the button to press. On a wide screen three frames on a light
   table (waiting, approved, posted) sit beside the card; they are drawn shapes, never a client's
   work, because this page is shared by every brand. On a phone it is the card alone.
3. **Thai first.** The realm turns on Thai and English with Thai as the default; a two-button switch
   (ไทย / EN) sits on the card. Wording where Keycloak's Thai reads stiff is replaced in plain Thai
   (`messages_th.properties`); errors stay deliberately vague (“wrong email or password”) so they do
   not reveal which accounts exist.
4. **Nothing from another host.** The Anuphan font (SIL OFL, licence next to the files) and the
   icons ship inside the theme; no font service, script or image is fetched from elsewhere.
5. **Development mounts the theme** (`compose.yaml`) and the dev realm selects it. **Stage 0**
   (added 2026-12-19, on the founder's order): the deploy bundle carries `keycloak/themes/` beside
   the deploy files, `infra/internal/compose.yaml` mounts it read-only, and `keycloak-setup.sh`
   sets `loginTheme=agency-os` with Thai first and English. Keycloak reads a theme once at start,
   so the setup script fingerprints the theme files and restarts Keycloak when they change (about
   half a minute without sign-in); without the files it keeps Keycloak's own `keycloak.v2` look
   rather than break every sign-in page.

## Alternatives considered

### Keep the stock page, set only the realm display name

- **Pros:** nothing to maintain.
- **Cons:** stays English and foreign-looking; the founder asked for the opposite.

### A sign-in form in the console that posts the password to Keycloak (direct grant)

- **Pros:** one codebase for every screen.
- **Cons:** the console would handle passwords and one-time codes, and lose Keycloak's brute-force
  protection, required actions and authenticator set-up flow. Rejected for security.

### Keycloakify (React-built themes)

- **Pros:** write the pages in React.
- **Cons:** a build toolchain and a generated JAR to keep in step with Keycloak upgrades, for pages
  that are mostly static. Plain FreeMarker plus one stylesheet is enough.

## Consequences

- One small theme to review on each Keycloak upgrade: `template.ftl` is a copy of the base frame
  and must keep its scripts (session polling, auth-session checks) when Keycloak changes them.
- The theme's colours repeat the console's named colours; a change to one should change the other.

## How it is enforced

- `modules/tenancy/test/keycloak-admin.contract.test.ts` boots the pinned Keycloak image with the
  dev realm and this theme, and checks the page renders in Thai by default and in English on
  request, keeps the field ids, and serves its stylesheet and font from Keycloak itself.

## Revisit triggers

- A Keycloak upgrade changes the base frame or the class hooks.
- Sign-in by LINE or another identity provider is added: its buttons need their own design.
