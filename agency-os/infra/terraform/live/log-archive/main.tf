locals {
  tags = merge(var.tags, {
    Project   = "agency-os"
    ManagedBy = "terraform"
    Stack     = "landing-zone/log-archive"
  })
}

data "aws_partition" "current" {}

locals {
  partition = data.aws_partition.current.partition
  suffix    = "${var.account_id}-${var.region}"

  cloudtrail_bucket_name = "${var.name_prefix}-cloudtrail-${local.suffix}"
  config_bucket_name     = "${var.name_prefix}-config-${local.suffix}"
  access_log_bucket_name = "${var.name_prefix}-s3-access-${local.suffix}"

  cloudtrail_bucket_arn = "arn:${local.partition}:s3:::${local.cloudtrail_bucket_name}"
  config_bucket_arn     = "arn:${local.partition}:s3:::${local.config_bucket_name}"

  trail_arn             = "arn:${local.partition}:cloudtrail:${var.region}:${var.management_account_id}:trail/${var.cloudtrail_name}"
  trail_context_pattern = "arn:${local.partition}:cloudtrail:*:${var.management_account_id}:trail/*"
  security_root_arn     = "arn:${local.partition}:iam::${var.security_account_id}:root"
}

# =============================================================================
# KMS keys
# =============================================================================
data "aws_iam_policy_document" "cloudtrail_key" {
  statement {
    sid       = "AllowOrgTrailEncrypt"
    effect    = "Allow"
    actions   = ["kms:GenerateDataKey*"]
    resources = ["*"]

    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }

    condition {
      test     = "StringLike"
      variable = "kms:EncryptionContext:aws:cloudtrail:arn"
      values   = [local.trail_context_pattern]
    }
  }

  statement {
    sid       = "AllowOrgTrailDescribeKey"
    effect    = "Allow"
    actions   = ["kms:DescribeKey"]
    resources = ["*"]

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

  statement {
    sid       = "AllowSecurityAccountDecryptLogs"
    effect    = "Allow"
    actions   = ["kms:Decrypt", "kms:ReEncryptFrom"]
    resources = ["*"]

    principals {
      type        = "AWS"
      identifiers = [local.security_root_arn]
    }

    condition {
      test     = "StringLike"
      variable = "kms:EncryptionContext:aws:cloudtrail:arn"
      values   = [local.trail_context_pattern]
    }
  }
}

module "cloudtrail_key" {
  source = "../../modules/kms-key"

  alias_name          = "${var.name_prefix}-org-cloudtrail"
  description         = "Encrypts organization CloudTrail log files."
  service_policy_json = data.aws_iam_policy_document.cloudtrail_key.json
}

data "aws_iam_policy_document" "config_key" {
  #checkov:skip=CKV_AWS_356:KMS key policy - "Resource: *" is the only valid value and means "this key"; use is restricted by aws:SourceOrgID / the security account principal.
  #checkov:skip=CKV_AWS_111:KMS key policy - GenerateDataKey is granted only to config.amazonaws.com acting for accounts of this organization (aws:SourceOrgID).
  statement {
    sid       = "AllowConfigDelivery"
    effect    = "Allow"
    actions   = ["kms:Decrypt", "kms:GenerateDataKey"]
    resources = ["*"]

    principals {
      type        = "Service"
      identifiers = ["config.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceOrgID"
      values   = [var.organization_id]
    }
  }

  statement {
    sid       = "AllowSecurityAccountDecrypt"
    effect    = "Allow"
    actions   = ["kms:Decrypt", "kms:DescribeKey"]
    resources = ["*"]

    principals {
      type        = "AWS"
      identifiers = [local.security_root_arn]
    }
  }
}

module "config_key" {
  source = "../../modules/kms-key"

  alias_name          = "${var.name_prefix}-config"
  description         = "Encrypts AWS Config snapshots and history for the organization."
  service_policy_json = data.aws_iam_policy_document.config_key.json
}

# =============================================================================
# Buckets
# =============================================================================
module "access_logs" {
  source = "../../modules/s3-access-log-bucket"

  bucket_name        = local.access_log_bucket_name
  source_bucket_arns = [local.cloudtrail_bucket_arn, local.config_bucket_arn]
}

data "aws_iam_policy_document" "cloudtrail_bucket" {
  statement {
    sid       = "AWSCloudTrailAclCheck"
    effect    = "Allow"
    actions   = ["s3:GetBucketAcl"]
    resources = [local.cloudtrail_bucket_arn]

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

  statement {
    sid    = "AWSCloudTrailWrite"
    effect = "Allow"
    actions = [
      "s3:PutObject",
    ]
    resources = [
      "${local.cloudtrail_bucket_arn}/AWSLogs/${var.management_account_id}/*",
      "${local.cloudtrail_bucket_arn}/AWSLogs/${var.organization_id}/*",
    ]

    principals {
      type        = "Service"
      identifiers = ["cloudtrail.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceArn"
      values   = [local.trail_arn]
    }
  }

  statement {
    sid       = "AllowSecurityAccountRead"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:ListBucket", "s3:GetBucketLocation"]
    resources = [local.cloudtrail_bucket_arn, "${local.cloudtrail_bucket_arn}/*"]

    principals {
      type        = "AWS"
      identifiers = [local.security_root_arn]
    }
  }
}

module "cloudtrail_bucket" {
  source = "../../modules/secure-log-bucket"

  bucket_name                = local.cloudtrail_bucket_name
  kms_key_arn                = module.cloudtrail_key.key_arn
  access_log_bucket_name     = module.access_logs.bucket_name
  service_policy_json        = data.aws_iam_policy_document.cloudtrail_bucket.json
  object_lock_mode           = var.object_lock_mode
  object_lock_retention_days = var.object_lock_retention_days
  expiration_days            = var.log_expiration_days
}

data "aws_iam_policy_document" "config_bucket" {
  statement {
    sid       = "AWSConfigBucketPermissionsCheck"
    effect    = "Allow"
    actions   = ["s3:GetBucketAcl", "s3:ListBucket"]
    resources = [local.config_bucket_arn]

    principals {
      type        = "Service"
      identifiers = ["config.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceOrgID"
      values   = [var.organization_id]
    }
  }

  statement {
    sid       = "AWSConfigBucketDelivery"
    effect    = "Allow"
    actions   = ["s3:PutObject"]
    resources = ["${local.config_bucket_arn}/AWSLogs/*/Config/*"]

    principals {
      type        = "Service"
      identifiers = ["config.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "s3:x-amz-acl"
      values   = ["bucket-owner-full-control"]
    }

    condition {
      test     = "StringEquals"
      variable = "aws:SourceOrgID"
      values   = [var.organization_id]
    }
  }

  statement {
    sid       = "AllowSecurityAccountRead"
    effect    = "Allow"
    actions   = ["s3:GetObject", "s3:ListBucket", "s3:GetBucketLocation"]
    resources = [local.config_bucket_arn, "${local.config_bucket_arn}/*"]

    principals {
      type        = "AWS"
      identifiers = [local.security_root_arn]
    }
  }
}

module "config_bucket" {
  source = "../../modules/secure-log-bucket"

  bucket_name                = local.config_bucket_name
  kms_key_arn                = module.config_key.key_arn
  access_log_bucket_name     = module.access_logs.bucket_name
  service_policy_json        = data.aws_iam_policy_document.config_bucket.json
  object_lock_mode           = var.object_lock_mode
  object_lock_retention_days = var.object_lock_retention_days
  expiration_days            = var.log_expiration_days
}

# =============================================================================
# This account's own baseline
# =============================================================================
module "account_baseline" {
  source = "../../modules/account-baseline"

  name_prefix         = var.name_prefix
  account_label       = "log-archive"
  monthly_budget_usd  = var.monthly_budget_usd
  budget_alert_emails = var.budget_alert_emails
  security_contact    = var.security_contact
}

module "config_recorder" {
  source = "../../modules/config-recorder"

  s3_bucket_name = module.config_bucket.bucket_name
  s3_kms_key_arn = module.config_key.key_arn

  depends_on = [module.config_bucket]
}
