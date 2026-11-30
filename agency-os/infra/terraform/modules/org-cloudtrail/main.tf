# Organization-wide, multi-region CloudTrail created in the MANAGEMENT
# account, delivering to the immutable bucket in the log-archive account.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  account_id     = data.aws_caller_identity.current.account_id
  partition      = data.aws_partition.current.partition
  region         = data.aws_region.current.region
  trail_arn      = "arn:${local.partition}:cloudtrail:${local.region}:${local.account_id}:trail/${var.trail_name}"
  log_group_name = "/aws/cloudtrail/${var.trail_name}"
}

# --- Optional CloudWatch Logs delivery --------------------------------------
data "aws_iam_policy_document" "logs_key" {
  count = var.enable_cloudwatch_logs ? 1 : 0

  statement {
    sid    = "AllowCloudWatchLogs"
    effect = "Allow"
    actions = [
      "kms:Decrypt*",
      "kms:Describe*",
      "kms:Encrypt*",
      "kms:GenerateDataKey*",
      "kms:ReEncrypt*",
    ]
    resources = ["*"]

    principals {
      type        = "Service"
      identifiers = ["logs.${local.region}.amazonaws.com"]
    }

    condition {
      test     = "ArnEquals"
      variable = "kms:EncryptionContext:aws:logs:arn"
      values   = ["arn:${local.partition}:logs:${local.region}:${local.account_id}:log-group:${local.log_group_name}"]
    }
  }
}

module "logs_key" {
  source = "../kms-key"
  count  = var.enable_cloudwatch_logs ? 1 : 0

  alias_name          = "${var.trail_name}-cloudwatch-logs"
  description         = "Encrypts the CloudWatch Logs copy of organization trail ${var.trail_name}."
  service_policy_json = data.aws_iam_policy_document.logs_key[0].json
  tags                = var.tags
}

resource "aws_cloudwatch_log_group" "this" {
  count = var.enable_cloudwatch_logs ? 1 : 0

  name              = local.log_group_name
  retention_in_days = var.cloudwatch_log_retention_days
  kms_key_id        = module.logs_key[0].key_arn
  tags              = var.tags
}

data "aws_iam_policy_document" "cloudtrail_assume" {
  count = var.enable_cloudwatch_logs ? 1 : 0

  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
  }
}

data "aws_iam_policy_document" "cloudtrail_to_logs" {
  count = var.enable_cloudwatch_logs ? 1 : 0

  statement {
    effect    = "Allow"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this[0].arn}:log-stream:*"]
  }
}

resource "aws_iam_role" "cloudtrail_to_logs" {
  count = var.enable_cloudwatch_logs ? 1 : 0

  name               = "${var.trail_name}-to-cloudwatch"
  description        = "Lets CloudTrail deliver organization trail ${var.trail_name} to CloudWatch Logs."
  assume_role_policy = data.aws_iam_policy_document.cloudtrail_assume[0].json
  tags               = var.tags
}

resource "aws_iam_role_policy" "cloudtrail_to_logs" {
  count = var.enable_cloudwatch_logs ? 1 : 0

  name   = "deliver-to-log-group"
  role   = aws_iam_role.cloudtrail_to_logs[0].id
  policy = data.aws_iam_policy_document.cloudtrail_to_logs[0].json
}

# --- Trail ------------------------------------------------------------------
resource "aws_cloudtrail" "this" {
  #checkov:skip=CKV_AWS_252:Per-file SNS delivery notifications have no consumer; alerting is done by GuardDuty, Security Hub and CloudWatch metric filters on the log group.
  name                          = var.trail_name
  s3_bucket_name                = var.s3_bucket_name
  kms_key_id                    = var.kms_key_arn
  is_organization_trail         = true
  is_multi_region_trail         = true
  include_global_service_events = true
  enable_log_file_validation    = true
  enable_logging                = true

  cloud_watch_logs_group_arn = var.enable_cloudwatch_logs ? "${aws_cloudwatch_log_group.this[0].arn}:*" : null
  cloud_watch_logs_role_arn  = var.enable_cloudwatch_logs ? aws_iam_role.cloudtrail_to_logs[0].arn : null

  event_selector {
    read_write_type           = "All"
    include_management_events = true
  }

  dynamic "insight_selector" {
    for_each = var.enable_insights ? ["ApiCallRateInsight", "ApiErrorRateInsight"] : []
    content {
      insight_type = insight_selector.value
    }
  }

  tags = var.tags

  depends_on = [aws_iam_role_policy.cloudtrail_to_logs]
}
