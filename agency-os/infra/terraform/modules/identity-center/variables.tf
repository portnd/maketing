variable "groups" {
  description = "Identity Center groups to create, keyed by a stable key, value = description. Users are added to groups by the Founder (or SCIM from the IdP), never assigned directly."
  type        = map(string)
  default = {
    platform-admins = "Break-glass / platform administrators (AdministratorAccess, 1h sessions)."
    engineers       = "Engineers (Engineer permission set)."
    auditors        = "Read-only access for audits and reviews."
    finance         = "Billing and cost management."
  }

  validation {
    condition     = alltrue([for k in keys(var.groups) : can(regex("^[a-z][a-z0-9-]{1,63}$", k))])
    error_message = "Group keys must be lowercase letters, digits and hyphens."
  }
}

variable "account_ids" {
  description = "Account IDs keyed by account key (e.g. management, security, log-archive, dev, staging, prod)."
  type        = map(string)
}

variable "account_assignments" {
  description = <<-EOT
    Which group gets which permission set in which account.
    - group:          key of var.groups
    - permission_set: AdministratorAccess | ReadOnly | Engineer | Billing
    - account:        key of var.account_ids
    Keys (not IDs) are used so plans work before new accounts have IDs.
  EOT
  type = list(object({
    group          = string
    permission_set = string
    account        = string
  }))
  default = []

  validation {
    condition     = alltrue([for a in var.account_assignments : contains(["AdministratorAccess", "ReadOnly", "Engineer", "Billing"], a.permission_set)])
    error_message = "permission_set must be AdministratorAccess, ReadOnly, Engineer or Billing."
  }

  validation {
    condition     = alltrue([for a in var.account_assignments : contains(keys(var.groups), a.group)])
    error_message = "Every assignment's group must be a key of var.groups."
  }

  validation {
    condition     = alltrue([for a in var.account_assignments : contains(keys(var.account_ids), a.account)])
    error_message = "Every assignment's account must be a key of var.account_ids."
  }
}

variable "session_durations" {
  description = "ISO-8601 session duration per permission set. Admin sessions are deliberately short."
  type        = map(string)
  default = {
    AdministratorAccess = "PT1H"
    Engineer            = "PT4H"
    ReadOnly            = "PT8H"
    Billing             = "PT4H"
  }

  validation {
    condition     = alltrue([for d in values(var.session_durations) : can(regex("^PT([1-9]|1[0-2])H$", d))])
    error_message = "Session durations must be PT1H .. PT12H."
  }
}

variable "tags" {
  description = "Tags applied to permission sets."
  type        = map(string)
  default     = {}
}
