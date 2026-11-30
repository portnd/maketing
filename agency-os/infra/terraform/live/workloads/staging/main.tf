locals {
  tags = merge(var.tags, {
    Project     = "agency-os"
    ManagedBy   = "terraform"
    Stack       = "landing-zone/workloads-staging"
    Environment = "staging"
  })
}

# Baseline of the staging workload account. Application infrastructure
# (networking, data, compute) lives in separate roots, not in the landing zone.

module "account_baseline" {
  source = "../../../modules/account-baseline"

  name_prefix         = var.name_prefix
  account_label       = "staging"
  monthly_budget_usd  = var.monthly_budget_usd
  budget_alert_emails = var.budget_alert_emails
  security_contact    = var.security_contact
}

module "config_recorder" {
  source = "../../../modules/config-recorder"

  s3_bucket_name = var.config_bucket_name
  s3_kms_key_arn = var.config_kms_key_arn
}
