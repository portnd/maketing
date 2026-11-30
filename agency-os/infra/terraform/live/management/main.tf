locals {
  tags = merge(var.tags, {
    Project   = "agency-os"
    ManagedBy = "terraform"
    Stack     = "landing-zone/management"
  })
}

# 1. Organization + OU tree + centralized root access
module "organization" {
  source = "../../modules/organization"
}

# 2. Preventive guardrails on the root (inherited by every OU and account)
module "scp_guardrails" {
  source = "../../modules/scp-guardrails"

  name_prefix           = var.name_prefix
  target_ids            = { root = module.organization.root_id }
  allowed_regions       = var.allowed_regions
  exempt_principal_arns = var.scp_exempt_principal_arns
}

# 3. Member accounts in their OUs, with opt-in regions enabled
module "accounts" {
  source = "../../modules/member-accounts"

  accounts = {
    for k, a in var.member_accounts : k => {
      name      = a.name
      email     = a.email
      parent_id = module.organization.ou_ids[a.ou]
    }
  }
  access_role_name = var.member_access_role_name
  opt_in_regions   = var.opt_in_regions

  # Guardrails must be in place before the first account exists.
  depends_on = [module.scp_guardrails]
}

# 4. Security account becomes delegated admin for the detective controls
module "delegated_admins" {
  source = "../../modules/delegated-admins"

  security_account_id = module.accounts.account_ids["security"]

  depends_on = [module.organization]
}

# 5. Workforce access (Identity Center must be enabled by hand first)
module "identity_center" {
  source = "../../modules/identity-center"

  groups              = var.identity_center_groups
  account_ids         = merge({ management = var.account_id }, module.accounts.account_ids)
  account_assignments = var.identity_center_assignments
}

# 6. Baseline of the management account itself
module "account_baseline" {
  source = "../../modules/account-baseline"

  name_prefix         = var.name_prefix
  account_label       = "management"
  monthly_budget_usd  = var.monthly_budget_usd
  budget_alert_emails = var.budget_alert_emails
  security_contact    = var.security_contact
}
