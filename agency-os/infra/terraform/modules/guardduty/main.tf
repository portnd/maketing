# Runs in the SECURITY account (GuardDuty delegated administrator).
#
# The detector in this account is created by GuardDuty when the management
# account designates it as delegated admin (live/management), so it is read
# here, not created. Every existing and future account is auto-enrolled.

data "aws_guardduty_detector" "this" {}

resource "aws_guardduty_organization_configuration" "this" {
  detector_id                      = data.aws_guardduty_detector.this.id
  auto_enable_organization_members = "ALL"
}

resource "aws_guardduty_organization_configuration_feature" "this" {
  for_each = var.features

  detector_id = data.aws_guardduty_detector.this.id
  name        = each.key
  auto_enable = "ALL"

  dynamic "additional_configuration" {
    for_each = each.value
    content {
      name        = additional_configuration.value
      auto_enable = "ALL"
    }
  }

  depends_on = [aws_guardduty_organization_configuration.this]
}

# The delegated admin's own detector is not covered by auto-enable.
resource "aws_guardduty_detector_feature" "self" {
  for_each = var.features

  detector_id = data.aws_guardduty_detector.this.id
  name        = each.key
  status      = "ENABLED"

  dynamic "additional_configuration" {
    for_each = each.value
    content {
      name   = additional_configuration.value
      status = "ENABLED"
    }
  }
}
