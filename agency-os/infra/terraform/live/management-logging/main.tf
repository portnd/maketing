locals {
  tags = merge(var.tags, {
    Project   = "agency-os"
    ManagedBy = "terraform"
    Stack     = "landing-zone/management-logging"
  })
}

# Runs in the MANAGEMENT account after live/log-archive exists:
# organization trail + the management account's own Config recorder.

module "org_cloudtrail" {
  source = "../../modules/org-cloudtrail"

  trail_name             = var.cloudtrail_name
  s3_bucket_name         = var.cloudtrail_bucket_name
  kms_key_arn            = var.cloudtrail_kms_key_arn
  enable_cloudwatch_logs = var.enable_cloudtrail_cloudwatch_logs
}

module "config_recorder" {
  source = "../../modules/config-recorder"

  s3_bucket_name = var.config_bucket_name
  s3_kms_key_arn = var.config_kms_key_arn
}
