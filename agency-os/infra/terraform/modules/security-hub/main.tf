# Runs in the SECURITY account (Security Hub delegated administrator) using
# central configuration: one configuration policy, associated with the org
# root, enables Security Hub + standards in every account and region linked
# to the home (aggregation) region.

data "aws_partition" "current" {}
data "aws_region" "current" {}

locals {
  standard_arns = [
    for s in var.standards :
    "arn:${data.aws_partition.current.partition}:securityhub:${data.aws_region.current.region}::${s}"
  ]
}

# Central configuration requires a finding aggregator in the home region.
resource "aws_securityhub_finding_aggregator" "this" {
  linking_mode      = length(var.linked_regions) > 0 ? "SPECIFIED_REGIONS" : "NO_REGIONS"
  specified_regions = length(var.linked_regions) > 0 ? var.linked_regions : null
}

resource "aws_securityhub_organization_configuration" "this" {
  auto_enable           = false
  auto_enable_standards = "NONE"

  organization_configuration {
    configuration_type = "CENTRAL"
  }

  depends_on = [aws_securityhub_finding_aggregator.this]
}

resource "aws_securityhub_configuration_policy" "this" {
  name        = "${var.name_prefix}-baseline"
  description = "Security Hub on, AWS FSBP + CIS standards, all new controls on."

  configuration_policy {
    service_enabled       = true
    enabled_standard_arns = local.standard_arns

    security_controls_configuration {
      disabled_control_identifiers = var.disabled_control_identifiers
    }
  }

  depends_on = [aws_securityhub_organization_configuration.this]
}

resource "aws_securityhub_configuration_policy_association" "root" {
  target_id = var.organization_root_id
  policy_id = aws_securityhub_configuration_policy.this.id
}
