# Creates member accounts inside their OUs and enables the required opt-in
# regions for each of them. Accounts are protected from deletion: closing an
# account is a deliberate, manual, audited operation.

resource "aws_organizations_account" "this" {
  for_each = var.accounts

  name      = each.value.name
  email     = each.value.email
  parent_id = each.value.parent_id
  role_name = var.access_role_name

  # Billing lives in the management account only.
  iam_user_access_to_billing = "DENY"
  close_on_deletion          = false

  tags = merge(var.tags, { AccountKey = each.key })

  lifecycle {
    prevent_destroy = true
    # These are create-time only in the Organizations API; ignoring them avoids
    # a forced replacement (i.e. account closure) after an import.
    ignore_changes = [role_name, iam_user_access_to_billing]
  }
}

locals {
  account_regions = {
    for pair in setproduct(keys(var.accounts), var.opt_in_regions) :
    "${pair[0]}/${pair[1]}" => { account_key = pair[0], region = pair[1] }
  }
}

resource "aws_account_region" "this" {
  for_each = local.account_regions

  account_id  = aws_organizations_account.this[each.value.account_key].id
  region_name = each.value.region
  enabled     = true
}

data "aws_partition" "current" {}
