variable "accounts" {
  description = <<-EOT
    Member accounts to create, keyed by a stable short name (e.g. "security").
    - name:      account display name
    - email:     unique root e-mail for the account (use a group/alias mailbox, never a person)
    - parent_id: OU ID the account is placed in
  EOT
  type = map(object({
    name      = string
    email     = string
    parent_id = string
  }))

  validation {
    condition     = alltrue([for k, a in var.accounts : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", a.email))])
    error_message = "Every account email must be a valid e-mail address."
  }

  validation {
    condition     = length(distinct([for a in values(var.accounts) : lower(a.email)])) == length(var.accounts)
    error_message = "Account e-mails must be unique."
  }

  validation {
    condition     = alltrue([for k in keys(var.accounts) : can(regex("^[a-z][a-z0-9-]{1,30}$", k))])
    error_message = "Account keys must be lowercase short names (a-z, 0-9, -)."
  }
}

variable "access_role_name" {
  description = "Name of the IAM role Organizations creates in each new account, trusted by the management account. The landing-zone roots assume this role."
  type        = string
  default     = "OrganizationAccountAccessRole"

  validation {
    condition     = can(regex("^[\\w+=,.@-]{1,64}$", var.access_role_name))
    error_message = "access_role_name must be a valid IAM role name."
  }
}

variable "opt_in_regions" {
  description = "Opt-in regions to enable in every member account (ap-southeast-7 Thailand is opt-in). Requires account.amazonaws.com trusted access."
  type        = list(string)
  default     = ["ap-southeast-7"]

  validation {
    condition     = alltrue([for r in var.opt_in_regions : can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", r))])
    error_message = "Each opt-in region must be a valid AWS region name."
  }
}

variable "tags" {
  description = "Tags applied to every account."
  type        = map(string)
  default     = {}
}
