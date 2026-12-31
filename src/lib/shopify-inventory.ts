export const INVENTORY_SET_MUTATION = `mutation CitadelInventorySet($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
    inventoryAdjustmentGroup { changes { name delta quantityAfterChange } }
    userErrors { field message code }
  }
}`;

export const INVENTORY_LEVEL_QUERY = `query CitadelInventoryLevel($id: ID!, $locationId: ID!) {
  inventoryItem(id: $id) {
    id
    tracked
    inventoryLevel(locationId: $locationId) {
      quantities(names: ["available"]) { name quantity }
    }
  }
}`;

export function inventorySetInput(input: {
  inventoryItemId: string;
  locationId: string;
  quantity: number;
}): Record<string, unknown> {
  return {
    name: "available",
    reason: "correction",
    quantities: [
      {
        inventoryItemId: input.inventoryItemId,
        locationId: input.locationId,
        quantity: Math.max(0, Math.floor(input.quantity)),
        changeFromQuantity: null,
      },
    ],
  };
}

export function nextAvailableQuantity(current: number, citadelQty: number): number {
  return Math.max(0, Math.floor(citadelQty));
}

export function shouldSkipShopifyPush(dryRun: boolean, skipShopify?: boolean): boolean {
  return dryRun || Boolean(skipShopify);
}
