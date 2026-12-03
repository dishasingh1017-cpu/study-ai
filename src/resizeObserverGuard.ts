interface GuardedWindow extends Window {
  __spResizeObserverPatched?: boolean;
}

export function installResizeObserverGuard(): void {
  if (typeof window === 'undefined') return;
  const win = window as GuardedWindow;
  if (win.__spResizeObserverPatched) return;
  win.__spResizeObserverPatched = true;

  const NativeResizeObserver = window.ResizeObserver;
  if (typeof NativeResizeObserver === 'function') {
    window.ResizeObserver = class SafeResizeObserver extends NativeResizeObserver {
      private pending = new Map<Element, ResizeObserverEntry>();
      private rafId: number | null = null;
      private disconnected = false;

      constructor(callback: ResizeObserverCallback) {
        super((entries, observer) => {
          if (this.disconnected) return;
          for (const entry of entries) {
            this.pending.set(entry.target, entry);
          }
          if (this.rafId === null) {
            this.rafId = window.requestAnimationFrame(() => {
              this.rafId = null;
              if (this.disconnected || this.pending.size === 0) return;
              const batch = Array.from(this.pending.values());
              this.pending.clear();
              callback(batch, observer);
            });
          }
        });
      }

      override observe(target: Element, options?: ResizeObserverOptions): void {
        this.disconnected = false;
        super.observe(target, options);
      }

      override unobserve(target: Element): void {
        this.pending.delete(target);
        super.unobserve(target);
      }

      override disconnect(): void {
        this.disconnected = true;
        this.pending.clear();
        if (this.rafId !== null) {
          window.cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        super.disconnect();
      }
    };
  }

  window.addEventListener(
    'error',
    (event) => {
      const msg = event.message ?? '';
      if (
        msg.includes('ResizeObserver loop completed with undelivered notifications') ||
        msg.includes('ResizeObserver loop limit exceeded')
      ) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    },
    true,
  );
}

installResizeObserverGuard();
