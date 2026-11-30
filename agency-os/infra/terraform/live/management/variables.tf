variable "account_id" {
  description = "Management (payer) account ID."
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.account_id))
    error_message = "account_id must be a 12-digit AWS account ID."
  }
}

variable "region" {
  description = "Home region of the landing zone."
  type        = string
  # ACTION_PLAN A8: Thailand (ap-southeast-7) is the target. Availability of every
  # service we need (Aurora PostgreSQL + pgvector, ElastiCache Valkey, ECS Fargate,
  # WAF, Bedrock, Security Hub central configuration, GuardDuty protection plans,
  # IAM Identity Center) MUST be verified in W0. Fallback: ap-southeast-1 (Singapore).
  default = "ap-southeast-7"

  validation {
    condition     = contains(["ap-southeast-7", "ap-southeast-1"], var.region)
    error_message = "region must be ap-southeast-7 (primary) or ap-southeast-1 (fallback)."
  }
}

variable "assume_role_name" {
  description = "Optional IAM role to assume in the management account. null = use the caller's credentials directly (Identity Center AdministratorAccess session)."
  type        = string
  default     = null

  validation {
    condition     = var.assume_role_name == null || can(regex("^[\\w+=,.@-]{1,64}$", var.assume_role_name))
    error_message = "assume_role_name must be null or a valid IAM role name."
  }
}

variable "name_prefix" {
  description = "Short prefix for resource names (lowercase)."
  type        = string
  default     = "agencyos"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,15}$", var.name_prefix))
    error_message = "name_prefix must be 2-16 chars: lowercase letters, digits, hyphens."
  }
}

variable "tags" {
  description = "Extra tags merged into the provider default_tags."
  type        = map(string)
  default     = {}
}

variable "monthly_budget_usd" {
  description = "Monthly cost budget for this account (USD)."
  type        = number

  validation {
    condition     = var.monthly_budget_usd > 0
    error_message = "monthly_budget_usd must be positive."
  }
}

variable "budget_alert_emails" {
  description = "Recipients of budget alerts (shared finance/ops mailbox)."
  type        = list(string)

  validation {
    condition     = length(var.budget_alert_emails) > 0 && alltrue([for e in var.budget_alert_emails : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", e))])
    error_message = "budget_alert_emails must contain at least one valid e-mail address."
  }
}

variable "security_contact" {
  description = "Security alternate contact for this account (Security Hub Account.1). null skips it."
  type = object({
    name  = string
    title = string
    email = string
    phone = string
  })
  default = null
}

variable "member_accounts" {
  description = <<-EOT
    Member accounts, keyed by account key. Required keys: security, log-archive,
    dev, staging, prod. `ou` is one of: security, infrastructure, workloads_dev,
    workloads_staging, workloads_prod, sandbox. Each e-mail must be a unique
    mailbox the company controls (e.g. aws+security@<domain>).
  EOT
  type = map(object({
    name  = string
    email = string
    ou    = string
  }))

  validation {
    condition     = length(setsubtract(["security", "log-archive", "dev", "staging", "prod"], keys(var.member_accounts))) == 0
    error_message = "member_accounts must contain security, log-archive, dev, staging and prod."
  }

  validation {
    condition     = alltrue([for a in values(var.member_accounts) : contains(["security", "infrastructure", "workloads_dev", "workloads_staging", "workloads_prod", "sandbox"], a.ou)])
    error_message = "ou must be one of security, infrastructure, workloads_dev, workloads_staging, workloads_prod, sandbox."
  }
}

variable "member_access_role_name" {
  description = "Role Organizations creates in each new account for the management account to assume."
  type        = string
  default     = "OrganizationAccountAccessRole"
}

variable "opt_in_regions" {
  description = "Opt-in regions to enable in every member account. The management account must enable these by hand first (README)."
  type        = list(string)
  default     = ["ap-southeast-7"]
}

variable "allowed_regions" {
  description = "Region allow-list enforced by SCP: primary, fallback, and us-east-1 for global services."
  type        = list(string)
  default     = ["ap-southeast-7", "ap-southeast-1", "us-east-1"]

  validation {
    condition     = contains(var.allowed_regions, var.region) && contains(var.allowed_regions, "us-east-1")
    error_message = "allowed_regions must include the home region and us-east-1 (global services)."
  }
}

variable "scp_exempt_principal_arns" {
  description = "Role ARN patterns exempt from the security-services and region guardrails (the landing-zone Terraform role in member accounts)."
  type        = list(string)
  default     = ["arn:aws:iam::*:role/OrganizationAccountAccessRole"]
}

variable "identity_center_groups" {
  description = "Identity Center groups (key => description)."
  type        = map(string)
  default = {
    platform-admins = "Platform administrators (AdministratorAccess, 1h sessions)."
    engineers       = "Engineers (Engineer in dev/staging, ReadOnly in prod)."
    auditors        = "Read-only access for audits and reviews."
    finance         = "Billing and cost management."
  }
}

variable "identity_center_assignments" {
  description = "Group -> permission set -> account key. Account keys: management + keys of member_accounts."
  type = list(object({
    group          = string
    permission_set = string
    account        = string
  }))
  default = [
    { group = "platform-admins", permission_set = "AdministratorAccess", account = "management" },
    { group = "platform-admins", permission_set = "AdministratorAccess", account = "security" },
    { group = "platform-admins", permission_set = "AdministratorAccess", account = "log-archive" },
    { group = "platform-admins", permission_set = "AdministratorAccess", account = "dev" },
    { group = "platform-admins", permission_set = "AdministratorAccess", account = "staging" },
    { group = "platform-admins", permission_set = "AdministratorAccess", account = "prod" },
    { group = "engineers", permission_set = "Engineer", account = "dev" },
    { group = "engineers", permission_set = "Engineer", account = "staging" },
    { group = "engineers", permission_set = "ReadOnly", account = "prod" },
    { group = "auditors", permission_set = "ReadOnly", account = "security" },
    { group = "auditors", permission_set = "ReadOnly", account = "log-archive" },
    { group = "auditors", permission_set = "ReadOnly", account = "dev" },
    { group = "auditors", permission_set = "ReadOnly", account = "staging" },
    { group = "auditors", permission_set = "ReadOnly", account = "prod" },
    { group = "finance", permission_set = "Billing", account = "management" },
  ]
}
