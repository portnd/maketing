# AWS Organization with all features, the OU tree, and centralized root access.
#
# OU layout (A9 in ACTION_PLAN.md):
#   Root
#   ├── Security          -> security, log-archive accounts
#   ├── Infrastructure    -> shared services (CI, networking) when needed
#   ├── Workloads
#   │   ├── Dev
#   │   ├── Staging
#   │   └── Prod
#   └── Sandbox           -> experiments, no production data

resource "aws_organizations_organization" "this" {
  feature_set                   = "ALL"
  aws_service_access_principals = var.aws_service_access_principals
  enabled_policy_types          = var.enabled_policy_types

  lifecycle {
    # Deleting the organization is never something Terraform should do.
    prevent_destroy = true
  }
}

locals {
  root_id = aws_organizations_organization.this.roots[0].id
}

resource "aws_organizations_organizational_unit" "security" {
  name      = "Security"
  parent_id = local.root_id
  tags      = var.tags
}

resource "aws_organizations_organizational_unit" "infrastructure" {
  name      = "Infrastructure"
  parent_id = local.root_id
  tags      = var.tags
}

resource "aws_organizations_organizational_unit" "workloads" {
  name      = "Workloads"
  parent_id = local.root_id
  tags      = var.tags
}

resource "aws_organizations_organizational_unit" "workloads_env" {
  for_each = toset(["Dev", "Staging", "Prod"])

  name      = each.key
  parent_id = aws_organizations_organizational_unit.workloads.id
  tags      = var.tags
}

resource "aws_organizations_organizational_unit" "sandbox" {
  name      = "Sandbox"
  parent_id = local.root_id
  tags      = var.tags
}

# Lets the management account remove root credentials from member accounts and
# run short, audited privileged root sessions (sts:AssumeRoot) instead.
resource "aws_iam_organizations_features" "this" {
  count = var.enable_centralized_root_access ? 1 : 0

  enabled_features = ["RootCredentialsManagement", "RootSessions"]

  depends_on = [aws_organizations_organization.this]
}
