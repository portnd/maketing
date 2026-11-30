# Runs in the MANAGEMENT account. Workforce access to every account goes
# through IAM Identity Center: groups -> permission sets -> accounts.
# No IAM users.
#
# Prerequisites done by hand (no public API at the time of writing):
#   * enable the Identity Center ORGANIZATION instance in the home region;
#   * Settings -> Authentication -> MFA: "Every time they sign in", allow
#     only security keys / built-in authenticators + authenticator apps, and
#     "Require them to register an MFA device at sign in".
# If an external IdP is connected later (A13), MFA is enforced there instead.

data "aws_ssoadmin_instances" "this" {}

locals {
  instance_arn      = one(data.aws_ssoadmin_instances.this.arns)
  identity_store_id = one(data.aws_ssoadmin_instances.this.identity_store_ids)

  permission_sets = {
    AdministratorAccess = {
      description      = "Full administrator. Short sessions; use only for break-glass and landing-zone changes."
      managed_policies = ["arn:aws:iam::aws:policy/AdministratorAccess"]
      inline_policy    = null
    }
    Engineer = {
      description      = "Build and operate workloads. No IAM users, no org/account/billing changes, cannot weaken logging or security services."
      managed_policies = ["arn:aws:iam::aws:policy/PowerUserAccess"]
      inline_policy    = data.aws_iam_policy_document.engineer_guardrails.json
    }
    ReadOnly = {
      description      = "View configuration and metadata. No access to data planes (objects, secrets, parameters, table items)."
      managed_policies = ["arn:aws:iam::aws:policy/ReadOnlyAccess"]
      inline_policy    = data.aws_iam_policy_document.readonly_no_data.json
    }
    Billing = {
      description      = "Billing, cost and budget management only."
      managed_policies = ["arn:aws:iam::aws:policy/job-function/Billing"]
      inline_policy    = null
    }
  }

  managed_attachments = merge([
    for ps, cfg in local.permission_sets : {
      for arn in cfg.managed_policies : "${ps}|${arn}" => { permission_set = ps, policy_arn = arn }
    }
  ]...)

  inline_policies = { for ps, cfg in local.permission_sets : ps => cfg.inline_policy if cfg.inline_policy != null }

  assignments = {
    for a in var.account_assignments :
    "${a.group}|${a.permission_set}|${a.account}" => a
  }
}

# --- Guardrail inline policies ---------------------------------------------
data "aws_iam_policy_document" "engineer_guardrails" {
  statement {
    sid    = "DenyGovernanceAndSecurityTampering"
    effect = "Deny"
    actions = [
      "account:*",
      "aws-portal:*",
      "billing:*",
      "cloudtrail:DeleteTrail",
      "cloudtrail:StopLogging",
      "cloudtrail:UpdateTrail",
      "config:DeleteConfigurationRecorder",
      "config:DeleteDeliveryChannel",
      "config:StopConfigurationRecorder",
      "guardduty:DeleteDetector",
      "guardduty:DisassociateFromAdministratorAccount",
      "guardduty:UpdateDetector",
      "kms:ScheduleKeyDeletion",
      "organizations:*",
      "securityhub:DisableSecurityHub",
      "sso:*",
    ]
    resources = ["*"]
  }

  statement {
    sid    = "DenyLongLivedCredentials"
    effect = "Deny"
    actions = [
      "iam:CreateAccessKey",
      "iam:CreateLoginProfile",
      "iam:CreateUser",
    ]
    resources = ["*"]
  }
}

data "aws_iam_policy_document" "readonly_no_data" {
  statement {
    sid    = "DenyDataPlaneReads"
    effect = "Deny"
    actions = [
      "athena:GetQueryResults",
      "dynamodb:BatchGetItem",
      "dynamodb:GetItem",
      "dynamodb:Query",
      "dynamodb:Scan",
      "ecr:BatchGetImage",
      "ecr:GetDownloadUrlForLayer",
      "kms:Decrypt",
      "lambda:GetFunction",
      "logs:GetLogEvents",
      "logs:FilterLogEvents",
      "rds-data:*",
      "s3:GetObject",
      "s3:GetObjectVersion",
      "secretsmanager:GetSecretValue",
      "sqs:ReceiveMessage",
      "ssm:GetParameter",
      "ssm:GetParameterHistory",
      "ssm:GetParameters",
      "ssm:GetParametersByPath",
    ]
    resources = ["*"]
  }
}

# --- Permission sets -----------------------------------------------------------
resource "aws_ssoadmin_permission_set" "this" {
  for_each = local.permission_sets

  name             = each.key
  description      = each.value.description
  instance_arn     = local.instance_arn
  session_duration = var.session_durations[each.key]
  tags             = var.tags
}

resource "aws_ssoadmin_managed_policy_attachment" "this" {
  for_each = local.managed_attachments

  instance_arn       = local.instance_arn
  permission_set_arn = aws_ssoadmin_permission_set.this[each.value.permission_set].arn
  managed_policy_arn = each.value.policy_arn
}

resource "aws_ssoadmin_permission_set_inline_policy" "this" {
  for_each = local.inline_policies

  instance_arn       = local.instance_arn
  permission_set_arn = aws_ssoadmin_permission_set.this[each.key].arn
  inline_policy      = each.value
}

# --- Groups and assignments -------------------------------------------------------
resource "aws_identitystore_group" "this" {
  for_each = var.groups

  identity_store_id = local.identity_store_id
  display_name      = each.key
  description       = each.value
}

resource "aws_ssoadmin_account_assignment" "this" {
  for_each = local.assignments

  instance_arn       = local.instance_arn
  permission_set_arn = aws_ssoadmin_permission_set.this[each.value.permission_set].arn
  principal_type     = "GROUP"
  principal_id       = aws_identitystore_group.this[each.value.group].group_id
  target_type        = "AWS_ACCOUNT"
  target_id          = var.account_ids[each.value.account]
}
