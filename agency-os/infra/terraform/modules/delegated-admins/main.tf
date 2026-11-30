# Runs in the MANAGEMENT account. Turns on the services the management
# account itself must enable and hands day-to-day administration of the
# detective controls to the security account (delegated administrator), so
# nobody needs to work in the management account.

# --- GuardDuty --------------------------------------------------------------
resource "aws_guardduty_detector" "management" {
  #checkov:skip=CKV2_AWS_3:Org-wide auto-enable (aws_guardduty_organization_configuration) is configured by the delegated admin in live/security (module guardduty); this is the management account's member detector.
  enable                       = true
  finding_publishing_frequency = var.guardduty_finding_publishing_frequency
}

resource "aws_guardduty_organization_admin_account" "this" {
  admin_account_id = var.security_account_id

  depends_on = [aws_guardduty_detector.management]
}

# --- Security Hub -----------------------------------------------------------
# Standards are enabled centrally by the security account's configuration
# policy, so the management account does not enable default standards here.
resource "aws_securityhub_account" "management" {
  enable_default_standards  = false
  control_finding_generator = "SECURITY_CONTROL"
  auto_enable_controls      = true
}

resource "aws_securityhub_organization_admin_account" "this" {
  admin_account_id = var.security_account_id

  depends_on = [aws_securityhub_account.management]
}

# --- AWS Config (aggregator + conformance packs) ----------------------------
resource "aws_organizations_delegated_administrator" "config" {
  account_id        = var.security_account_id
  service_principal = "config.amazonaws.com"
}

resource "aws_organizations_delegated_administrator" "config_multiaccountsetup" {
  account_id        = var.security_account_id
  service_principal = "config-multiaccountsetup.amazonaws.com"
}

# --- IAM Access Analyzer ----------------------------------------------------
resource "aws_organizations_delegated_administrator" "access_analyzer" {
  account_id        = var.security_account_id
  service_principal = "access-analyzer.amazonaws.com"
}
