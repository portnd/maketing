variable "account_id" {
  description = "Management account ID (where the state bucket lives)."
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

variable "state_admin_principal_arns" {
  description = "IAM principal ARN patterns allowed to read/write state objects, e.g. arn:aws:iam::<mgmt-id>:role/aws-reserved/sso.amazonaws.com/*/AWSReservedSSO_AdministratorAccess_* and, later, the CI deploy role."
  type        = list(string)
}
