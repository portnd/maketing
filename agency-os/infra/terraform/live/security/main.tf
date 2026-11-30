locals {
  tags = merge(var.tags, {
    Project   = "agency-os"
    ManagedBy = "terraform"
    Stack     = "landing-zone/security"
  })
}

# Runs in the SECURITY account (delegated administrator for GuardDuty,
# Security Hub, AWS Config and IAM Access Analyzer).

module "guardduty" {
  source = "../../modules/guardduty"
}

module "security_hub" {
  source = "../../modules/security-hub"

  name_prefix          = var.name_prefix
  organization_root_id = var.organization_root_id
  linked_regions       = [for r in var.securityhub_linked_regions : r if r != var.region]
  standards            = var.securityhub_standards
}

module "config_aggregator" {
  source = "../../modules/config-aggregator"

  name_prefix = var.name_prefix
}

module "account_baseline" {
  source = "../../modules/account-baseline"

  name_prefix          = var.name_prefix
  account_label        = "security"
  access_analyzer_type = "ORGANIZATION"
  monthly_budget_usd   = var.monthly_budget_usd
  budget_alert_emails  = var.budget_alert_emails
  security_contact     = var.security_contact
}

module "config_recorder" {
  source = "../../modules/config-recorder"

  s3_bucket_name = var.config_bucket_name
  s3_kms_key_arn = var.config_kms_key_arn
}
