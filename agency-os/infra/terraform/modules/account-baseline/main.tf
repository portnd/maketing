# Per-account security baseline. Apply in EVERY account (management,
# security, log-archive, workloads) in the home region.

# --- S3: no public buckets, account-wide ------------------------------------
resource "aws_s3_account_public_access_block" "this" {
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# --- EBS / AMI: encrypted by default, never shared publicly -----------------
resource "aws_ebs_encryption_by_default" "this" {
  enabled = true
}

resource "aws_ebs_default_kms_key" "this" {
  count = var.ebs_default_kms_key_arn == null ? 0 : 1

  key_arn = var.ebs_default_kms_key_arn
}

resource "aws_ebs_snapshot_block_public_access" "this" {
  state = "block-all-sharing"
}

resource "aws_ec2_image_block_public_access" "this" {
  state = "block-new-sharing"
}

# --- IAM ---------------------------------------------------------------------
# Humans use IAM Identity Center; this policy only matters if an IAM user is
# ever created (break-glass). Values follow CIS AWS Foundations.
resource "aws_iam_account_password_policy" "this" {
  minimum_password_length        = 14
  require_lowercase_characters   = true
  require_uppercase_characters   = true
  require_numbers                = true
  require_symbols                = true
  allow_users_to_change_password = true
  max_password_age               = 90
  password_reuse_prevention      = 24
  hard_expiry                    = false
}

# Session tokens from the global STS endpoint must be valid in opt-in regions
# such as ap-southeast-7.
resource "aws_iam_security_token_service_preferences" "this" {
  global_endpoint_token_version = "v2Token"
}

resource "aws_accessanalyzer_analyzer" "this" {
  analyzer_name = "${var.name_prefix}-${var.account_label}-${lower(var.access_analyzer_type)}"
  type          = var.access_analyzer_type
  tags          = var.tags
}

# --- Contacts ------------------------------------------------------------------
resource "aws_account_alternate_contact" "security" {
  count = var.security_contact == null ? 0 : 1

  alternate_contact_type = "SECURITY"
  name                   = var.security_contact.name
  title                  = var.security_contact.title
  email_address          = var.security_contact.email
  phone_number           = var.security_contact.phone
}

# --- Cost guardrail ----------------------------------------------------------------
resource "aws_budgets_budget" "monthly" {
  name         = "${var.name_prefix}-${var.account_label}-monthly"
  budget_type  = "COST"
  limit_amount = format("%.2f", var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = var.budget_alert_emails
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = var.budget_alert_emails
  }

  tags = var.tags
}
