# Customer-managed KMS key with rotation and an explicit key policy.
# The owning account's IAM is the key administrator (so access is governed by
# IAM policies + SCPs); service usage is granted only via service_policy_json.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

data "aws_iam_policy_document" "this" {
  source_policy_documents = var.service_policy_json == null ? [] : [var.service_policy_json]

  #checkov:skip=CKV_AWS_109:Key policy - "Resource: *" means "this key"; permissions are delegated to the owning account's IAM, which is the AWS-recommended default key-policy statement.
  #checkov:skip=CKV_AWS_111:Key policy - "Resource: *" means "this key"; write access is limited to principals in the owning account via IAM.
  #checkov:skip=CKV_AWS_356:Key policy - "Resource: *" is the only valid resource in a key policy and refers to this key.
  statement {
    sid       = "EnableOwningAccountIamPolicies"
    effect    = "Allow"
    actions   = ["kms:*"]
    resources = ["*"]

    principals {
      type        = "AWS"
      identifiers = ["arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:root"]
    }
  }
}

resource "aws_kms_key" "this" {
  description             = var.description
  key_usage               = "ENCRYPT_DECRYPT"
  enable_key_rotation     = true
  rotation_period_in_days = var.rotation_period_in_days
  deletion_window_in_days = var.deletion_window_in_days
  policy                  = data.aws_iam_policy_document.this.json
  tags                    = var.tags
}

resource "aws_kms_alias" "this" {
  name          = "alias/${var.alias_name}"
  target_key_id = aws_kms_key.this.key_id
}
