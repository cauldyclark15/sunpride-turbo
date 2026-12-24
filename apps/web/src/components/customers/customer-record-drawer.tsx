"use client";

import { useCallback } from "react";
import { useApiStore } from "../../lib/api";
import { Drawer } from "../cockpit/kit/drawer";
import { CustomerEditor } from "./customer-editor";

/**
 * A customer record opened over the list it was chosen from, so Close returns to
 * that list with its search, filters and selection still there.
 */
export function CustomerRecordDrawer({ customerId, onClose }: Props) {
  return customerId ? (
    <OpenRecord customerId={customerId} onClose={onClose} />
  ) : null;
}

type Props = {
  customerId: string | null;
  /** Pass a state setter or other stable function: the drawer refocuses when it changes. */
  onClose: (next: null) => void;
};

function OpenRecord({ customerId, onClose }: Props & { customerId: string }) {
  const store = useApiStore();
  const close = useCallback(() => {
    // The Setup list underneath may show details that were just edited.
    store.invalidate([["setup"]], { immediate: true });
    onClose(null);
  }, [store, onClose]);
  return (
    <Drawer open title="Customer" wide onClose={close}>
      <CustomerEditor key={customerId} customerId={customerId} />
    </Drawer>
  );
}
