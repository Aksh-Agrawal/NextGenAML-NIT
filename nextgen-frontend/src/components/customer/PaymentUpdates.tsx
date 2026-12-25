"use client";

import { useEffect } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { wsUrl } from "@/lib/useLiveTransactions";

/** Reload everything that a payment can change. */
export const refreshPayments = (queryClient: QueryClient) =>
  Promise.all(["summary", "transactions", "payees"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));

/** Refreshes the open page when one of the customer's own payments changes. */
export function PaymentUpdates() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let socket: WebSocket;
    let timer: number | undefined;
    let tries = 0;
    let closed = false;
    const connect = () => {
      socket = new WebSocket(wsUrl());
      socket.onopen = () => {
        if (tries > 0) void refreshPayments(queryClient);  // something may have changed while offline
        tries = 0;
      };
      socket.onmessage = () => void refreshPayments(queryClient);
      socket.onclose = () => {
        if (closed) return;
        tries += 1;
        timer = window.setTimeout(connect, Math.min(30_000, 1000 * 2 ** tries));
      };
    };
    connect();
    return () => {
      closed = true;
      window.clearTimeout(timer);
      socket.close();
    };
  }, [queryClient]);
  return null;
}
