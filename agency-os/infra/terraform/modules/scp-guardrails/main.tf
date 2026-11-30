# Preventive guardrails (Service Control Policies).
#
# AWS allows at most 5 SCPs per target (FullAWSAccess counts as one), so the
# controls are grouped into three policies, leaving headroom at the root:
#   1. baseline         - cannot leave the org; no root-user actions in members
#   2. security-services - cannot disable CloudTrail / GuardDuty / Config /
#                          Security Hub / Access Analyzer
#   3. region-allowlist  - regional APIs only in allowed regions
#
# SCPs never apply to the management account; it is protected by having no
# workloads, Identity Center MFA and short admin sessions instead.

locals {
  exempt_condition = {
    test     = "ArnNotLike"
    variable = "aws:PrincipalArn"
    values   = var.exempt_principal_arns
  }
}

# ---------------------------------------------------------------------------
# 1. Baseline
# ---------------------------------------------------------------------------
data "aws_iam_policy_document" "baseline" {
  statement {
    sid       = "DenyLeaveOrganization"
    effect    = "Deny"
    actions   = ["organizations:LeaveOrganization"]
    resources = ["*"]
  }

  # Root user of member accounts may do nothing. Privileged root sessions
  # started centrally by the management account via sts:AssumeRoot carry
  # aws:AssumedRoot and are allowed (they are short-lived, task-scoped and
  # logged by CloudTrail).
  statement {
    sid       = "DenyRootUser"
    effect    = "Deny"
    actions   = ["*"]
    resources = ["*"]

    condition {
      test     = "StringLike"
      variable = "aws:PrincipalArn"
      values   = ["arn:aws:iam::*:root"]
    }

    condition {
      test     = "Null"
      variable = "aws:AssumedRoot"
      values   = ["true"]
    }
  }
}

# ---------------------------------------------------------------------------
# 2. Protect detective security services
# ---------------------------------------------------------------------------
data "aws_iam_policy_document" "security_services" {
  statement {
    sid    = "ProtectCloudTrail"
    effect = "Deny"
    actions = [
      "cloudtrail:DeleteEventDataStore",
      "cloudtrail:DeleteTrail",
      "cloudtrail:PutEventSelectors",
      "cloudtrail:PutInsightSelectors",
      "cloudtrail:StopEventDataStoreIngestion",
      "cloudtrail:StopLogging",
      "cloudtrail:UpdateEventDataStore",
      "cloudtrail:UpdateTrail",
    ]
    resources = ["*"]

    condition {
      test     = local.exempt_condition.test
      variable = local.exempt_condition.variable
      values   = local.exempt_condition.values
    }
  }

  statement {
    sid    = "ProtectGuardDuty"
    effect = "Deny"
    actions = [
      "guardduty:CreateFilter",
      "guardduty:DeleteDetector",
      "guardduty:DeleteFilter",
      "guardduty:DeleteIPSet",
      "guardduty:DeleteMembers",
      "guardduty:DeletePublishingDestination",
      "guardduty:DeleteThreatIntelSet",
      "guardduty:DisassociateFromAdministratorAccount",
      "guardduty:DisassociateFromMasterAccount",
      "guardduty:DisassociateMembers",
      "guardduty:StopMonitoringMembers",
      "guardduty:UpdateDetector",
      "guardduty:UpdateFilter",
      "guardduty:UpdateIPSet",
      "guardduty:UpdateMalwareScanSettings",
      "guardduty:UpdatePublishingDestination",
      "guardduty:UpdateThreatIntelSet",
    ]
    resources = ["*"]

    condition {
      test     = local.exempt_condition.test
      variable = local.exempt_condition.variable
      values   = local.exempt_condition.values
    }
  }

  statement {
    sid    = "ProtectConfig"
    effect = "Deny"
    actions = [
      "config:DeleteAggregationAuthorization",
      "config:DeleteConfigurationAggregator",
      "config:DeleteConfigurationRecorder",
      "config:DeleteDeliveryChannel",
      "config:DeleteRetentionConfiguration",
      "config:PutConfigurationRecorder",
      "config:PutDeliveryChannel",
      "config:PutRetentionConfiguration",
      "config:StopConfigurationRecorder",
    ]
    resources = ["*"]

    condition {
      test     = local.exempt_condition.test
      variable = local.exempt_condition.variable
      values   = local.exempt_condition.values
    }
  }

  statement {
    sid    = "ProtectSecurityHub"
    effect = "Deny"
    actions = [
      "securityhub:BatchDisableStandards",
      "securityhub:DeleteActionTarget",
      "securityhub:DeleteConfigurationPolicy",
      "securityhub:DeleteFindingAggregator",
      "securityhub:DeleteInsight",
      "securityhub:DeleteMembers",
      "securityhub:DisableImportFindingsForProduct",
      "securityhub:DisableOrganizationAdminAccount",
      "securityhub:DisableSecurityHub",
      "securityhub:DisassociateFromAdministratorAccount",
      "securityhub:DisassociateFromMasterAccount",
      "securityhub:DisassociateMembers",
      "securityhub:StartConfigurationPolicyDisassociation",
      "securityhub:UpdateSecurityControl",
      "securityhub:UpdateStandardsControl",
    ]
    resources = ["*"]

    condition {
      test     = local.exempt_condition.test
      variable = local.exempt_condition.variable
      values   = local.exempt_condition.values
    }
  }

  statement {
    sid    = "ProtectAccessAnalyzer"
    effect = "Deny"
    actions = [
      "access-analyzer:DeleteAnalyzer",
    ]
    resources = ["*"]

    condition {
      test     = local.exempt_condition.test
      variable = local.exempt_condition.variable
      values   = local.exempt_condition.values
    }
  }
}

# ---------------------------------------------------------------------------
# 3. Region allow-list
# ---------------------------------------------------------------------------
data "aws_iam_policy_document" "region_allowlist" {
  statement {
    sid         = "DenyOutsideAllowedRegions"
    effect      = "Deny"
    not_actions = var.global_service_actions
    resources   = ["*"]

    condition {
      test     = "StringNotEquals"
      variable = "aws:RequestedRegion"
      values   = var.allowed_regions
    }

    condition {
      test     = local.exempt_condition.test
      variable = local.exempt_condition.variable
      values   = local.exempt_condition.values
    }
  }
}

locals {
  policies = {
    baseline = {
      description = "Deny leaving the organization and any member-account root user activity."
      content     = data.aws_iam_policy_document.baseline.minified_json
    }
    security-services = {
      description = "Deny disabling or tampering with CloudTrail, GuardDuty, Config, Security Hub and Access Analyzer."
      content     = data.aws_iam_policy_document.security_services.minified_json
    }
    region-allowlist = {
      description = "Deny regional API calls outside: ${join(", ", var.allowed_regions)}."
      content     = data.aws_iam_policy_document.region_allowlist.minified_json
    }
  }

  attachments = {
    for pair in setproduct(keys(local.policies), keys(var.target_ids)) :
    "${pair[0]}/${pair[1]}" => { policy = pair[0], target = pair[1] }
  }
}

resource "aws_organizations_policy" "this" {
  for_each = local.policies

  name        = "${var.name_prefix}-${each.key}"
  description = each.value.description
  type        = "SERVICE_CONTROL_POLICY"
  content     = each.value.content
  tags        = var.tags
}

resource "aws_organizations_policy_attachment" "this" {
  for_each = local.attachments

  policy_id = aws_organizations_policy.this[each.value.policy].id
  target_id = var.target_ids[each.value.target]
}
