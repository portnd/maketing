# Agency OS — AWS landing zone (Terraform)

This folder holds the multi-account foundation for Agency OS (ACTION_PLAN.md A8, A9, A11, A12, A14 and critical-path item C1). It covers the landing zone only. Networking, data, compute and app infrastructure will get their own roots later, in sibling folders.

> **Status:** written and validated offline (`fmt`, `validate`, Checkov). Nothing has been planned or applied against AWS yet, because no credentials exist.

## Layout

```
infra/terraform/
├── modules/                      # small, single-purpose, reusable
│   ├── organization/             # AWS Organizations (all features), OU tree, centralized root access
│   ├── scp-guardrails/           # SCPs: baseline (leave-org, root user), security-services, region allow-list
│   ├── member-accounts/          # member accounts in their OUs + opt-in region enablement
│   ├── delegated-admins/         # (management) GuardDuty/Security Hub/Config/Access Analyzer -> security account
│   ├── identity-center/          # permission sets, groups, account assignments
│   ├── kms-key/                  # CMK with rotation + explicit key policy
│   ├── s3-access-log-bucket/     # S3 server-access-log target bucket
│   ├── secure-log-bucket/        # KMS + versioned + Object Lock + access-logged log bucket
│   ├── state-backend/            # Terraform remote-state bucket (S3 native locking)
│   ├── org-cloudtrail/           # organization, multi-region trail (+ encrypted CloudWatch Logs copy)
│   ├── guardduty/                # (security) org-wide auto-enable + protection plans
│   ├── security-hub/             # (security) central configuration: FSBP + CIS on every account
│   ├── config-recorder/          # per-account Config recorder -> central bucket
│   ├── config-aggregator/        # (security) org-wide Config aggregator
│   └── account-baseline/         # S3 PAB, EBS encryption, IAM password policy, Access Analyzer,
│                                 #   budget alerts, security contact, STS v2 tokens, snapshot/AMI public block
└── live/                         # root configurations, one state each
    ├── bootstrap/                # (management) state bucket + KMS key
    ├── management/               # org, OUs, SCPs, accounts, delegated admins, Identity Center, baseline
    ├── log-archive/              # KMS keys, CloudTrail/Config/access-log buckets, baseline, recorder
    ├── management-logging/       # (management) org CloudTrail + management Config recorder
    ├── security/                 # GuardDuty, Security Hub, Config aggregator, org Access Analyzer, baseline
    └── workloads/{dev,staging,prod}/   # baseline + Config recorder per workload account
```

Each root has `versions.tf`, `providers.tf`, `variables.tf`, `main.tf`, `outputs.tf`, a `backend.hcl.example` and a `terraform.tfvars.example`. Roots contain no resources of their own. They only wire modules together, plus the service policy documents that are specific to the log-archive account.

### Design rules

- **No hard-coded secrets, account IDs or org IDs.** Everything comes in through variables with `validation` blocks. Real `*.tfvars` and `backend.hcl` files are git-ignored. Only the `*.example` files are committed.
- **One provider per root.** It sets `allowed_account_ids = [var.account_id]`, so a root can never touch the wrong account. Member roots reach their account with `assume_role` (`OrganizationAccountAccessRole` by default). After CI exists, that role should be replaced by a dedicated least-privilege Terraform role (OIDC from GitHub).
- **Remote state.** State goes to S3 using the partial `backend "s3" {}` block, with `use_lockfile = true` (S3 native locking, no DynamoDB) and `encrypt = true` plus a CMK. All roots share one bucket and use different keys.
- **Version pins.** `required_version = ">= 1.11.0, < 2.0.0"`: 1.11 is the version where S3 native locking became GA. It is a range on purpose, so OpenTofu stays an option (A11). CI pins the exact image, `hashicorp/terraform:1.17.2`. The AWS provider is `~> 6.74` in roots and `>= 6.0, < 7.0` in modules. The `.terraform.lock.hcl` of each root is committed, with hashes for `linux_amd64`, `linux_arm64`, `darwin_arm64` and `darwin_amd64`.

## Security controls at a glance

| Control                                                                                                                                                  | Where                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Cannot leave org; member root user denied (except audited `sts:AssumeRoot` sessions)                                                                     | `scp-guardrails` (baseline)            |
| Cannot stop or delete CloudTrail, GuardDuty, Config, Security Hub or Access Analyzer                                                                     | `scp-guardrails` (security-services)   |
| Regional APIs only in `ap-southeast-7`, `ap-southeast-1`, `us-east-1`                                                                                    | `scp-guardrails` (region-allowlist)    |
| Member accounts have no root credentials (centralized root access)                                                                                       | `organization`                         |
| Org-wide, multi-region CloudTrail with log-file validation, KMS-encrypted, immutable (Object Lock), access-logged, ~7-year retention                     | `org-cloudtrail` + `secure-log-bucket` |
| GuardDuty everywhere (S3, EKS, EBS malware, RDS, Lambda, Runtime Monitoring incl. ECS Fargate)                                                           | `guardduty`                            |
| Security Hub everywhere with AWS FSBP + CIS v3.0.0, findings aggregated into the home region                                                             | `security-hub`                         |
| AWS Config in every account, org aggregator in security                                                                                                  | `config-recorder`, `config-aggregator` |
| Access Analyzer: org-level in security, account-level elsewhere                                                                                          | `account-baseline`                     |
| S3 account public access block, EBS default encryption, no public snapshots or AMIs, CIS password policy, STS v2 tokens, security contact, budget alerts | `account-baseline`                     |
| Workforce access only through Identity Center groups: AdministratorAccess (1h), Engineer (4h), ReadOnly without data-plane reads (8h), Billing (4h)      | `identity-center`                      |

SCPs do not apply to the management account. It is protected another way: it runs no workloads, everyone signs in through Identity Center with MFA, and admin sessions are short.

**SCP exemptions.** `scp_exempt_principal_arns` (default `arn:aws:iam::*:role/OrganizationAccountAccessRole`) lets the landing-zone Terraform manage the protected services in member accounts. Keep the list minimal. When the dedicated CI role arrives, swap it in.

## Bootstrap order

Steps marked **[Founder]** have to be done by hand. They involve billing, identity or account ownership, or there is no API for them.

1. **[Founder] Create the management account.** Use a company-owned group mailbox, not a personal one. Turn on MFA for the root user with a hardware key, put the root credentials in a safe, set the billing and contact details, and register the Thai legal entity. Enable IAM access to billing for the account.
2. **[Founder] Enable the opt-in region `ap-southeast-7`** in the management account (Account → AWS Regions). Terraform enables it in the member accounts later, through `aws_account_region`.
3. **[Founder] Enable IAM Identity Center** as an _organization instance_ in the home region, then set up MFA. These are console settings with no public API:
   - Settings → Authentication → Multi-factor authentication → _Every time they sign in (always-on)_.
   - Allowed MFA types: security keys and built-in authenticators, plus authenticator apps.
   - _If a user does not yet have a registered MFA device_: **Require them to register an MFA device at sign in**.
   - Create the first admin user and sign in through the Identity Center portal. From this point on, do not use the root user.
   - Note: enabling the organization instance needs AWS Organizations. If the console asks, let it create the organization, then import it (`terraform import module.organization.aws_organizations_organization.this <o-id>`).
4. **[Founder] W0 region check (A8).** Confirm that `ap-southeast-7` offers every service the plan needs: Aurora PostgreSQL + pgvector, ElastiCache (Valkey), ECS Fargate, WAF, Bedrock (including the regions its cross-region inference profile uses, which must then be added to `allowed_regions`), Identity Center, Security Hub central configuration and the GuardDuty protection plans. If anything is missing, set `region = "ap-southeast-1"` in every root before the first apply.
5. **`live/bootstrap`** (management credentials). The first run uses local state through `local_override.tf.example`, then the state is migrated into the new bucket. See the comments in that file.
6. **`live/management`**: organization, OUs, SCPs, accounts, opt-in regions, delegated admins, Identity Center permission sets, groups and assignments, and the management baseline.
   - **[Founder]** Confirm the root mailbox of each new account, and add users to the Identity Center groups.
   - Wait until `ap-southeast-7` shows _Enabled_ in each member account. This can take minutes to hours.
7. **`live/log-archive`** (assumes `OrganizationAccountAccessRole` in log-archive). Inputs come from the management outputs.
8. **`live/management-logging`** (management credentials): the organization trail and the management Config recorder. Inputs come from the log-archive outputs, and `cloudtrail_name` must be the same in both roots.
9. **`live/security`**: GuardDuty, Security Hub central configuration, Config aggregator and the org Access Analyzer.
10. **`live/workloads/dev`, `staging`, `prod`**: account baseline and Config recorder.
11. **[Founder]** Each account's root user gets a confirmation e-mail. With centralized root access on, you can delete member root credentials from the IAM console of the management account (Root access management).
12. After you have checked that CloudTrail and Config objects arrive and can be read, switch `object_lock_mode` to `COMPLIANCE` in `live/log-archive`. This cannot be undone.

Run each root like this:

```bash
cd live/<root>
cp backend.hcl.example backend.hcl            # fill in bucket + kms_key_id from live/bootstrap
cp terraform.tfvars.example terraform.tfvars  # fill in IDs / e-mails
terraform init -backend-config=backend.hcl
terraform plan -out=tfplan
terraform apply tfplan
```

How outputs feed the next root: `management.organization_id` goes to log-archive. `management.organization_root_id` goes to security. `management.account_ids[*]` gives each member root its `account_id`. `log-archive.{cloudtrail_bucket_name,cloudtrail_kms_key_arn}` goes to management-logging. `log-archive.{config_bucket_name,config_kms_key_arn}` goes to every root that has a Config recorder.

### Known follow-ups (not in this landing zone)

- **Secondary regions.** GuardDuty and Config recorders run in the home region only. Security Hub aggregates `ap-southeast-1` and `us-east-1`. AWS provider v6 supports a per-resource `region` argument, which makes adding GuardDuty and Config to the other allowed regions a small change. Do it once workloads use a second region.
- **Default VPCs and security groups.** Remove or lock down the default VPCs in each account (Security Hub EC2.2 / EC2.6) in the networking root.
- **CI role.** Add a GitHub OIDC role per account and replace `OrganizationAccountAccessRole` in the providers and in `scp_exempt_principal_arns`.
- **Replication.** Cross-region replication of log and state buckets is intentionally off for data residency (PDPA). Decide in a DR ADR.
- **Control Tower (A9).** This code uses plain Organizations so that everything stays in Terraform. If Control Tower is adopted later, it has to be enrolled over these resources. Record the decision in an ADR.

## Validate offline (no AWS credentials needed)

```bash
cd agency-os/infra/terraform
TF=hashicorp/terraform:1.17.2

# 1. Formatting
docker run --rm -v "$PWD":/w -w /w $TF fmt -check -recursive

# 2. Init (downloads the provider from the registry, never contacts AWS) + validate, per root
for r in bootstrap management log-archive management-logging security \
         workloads/dev workloads/staging workloads/prod; do
  docker run --rm -v "$PWD":/w -w /w/live/$r $TF init -backend=false -input=false
  docker run --rm -v "$PWD":/w -w /w/live/$r $TF validate
done

# 3. IaC security scan (CI gate, ENGINEERING_STANDARDS 8.1)
docker run --rm -v "$PWD":/tf bridgecrew/checkov -d /tf --framework terraform

# 4. Optional lint (.tflint.hcl; --init downloads the AWS ruleset from GitHub)
docker run --rm -v "$PWD":/data -w /data --entrypoint sh ghcr.io/terraform-linters/tflint \
  -c 'tflint --init && tflint --recursive'
```

Last offline run (2026-12-01): `fmt -check` was clean, `validate` succeeded for all 8 roots, and Checkov 3.4.12 reported 365 passed, 0 failed and 25 skipped. CI should pin the Checkov image to the same version.

Checkov suppressions are always inline (`#checkov:skip=<ID>:<reason>`), each with its justification next to the resource. Any new skip needs a reviewer from CODEOWNERS.

When a provider version changes, refresh the lock files for every platform:

```bash
docker run --rm -v "$PWD":/w -w /w/live/<root> $TF providers lock \
  -platform=linux_amd64 -platform=linux_arm64 -platform=darwin_arm64 -platform=darwin_amd64
```
