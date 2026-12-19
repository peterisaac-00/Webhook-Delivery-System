import net from "node:net";

/**
 * A raw TCP pass-through that can simulate a network outage for one dependency
 * without stopping the shared Compose service. `outage()` stops accepting
 * connections and destroys every active socket; `restore()` listens again on
 * the same port so clients can reconnect. Used by dependency-failure tests for
 * PostgreSQL and Redis.
 */
export interface TcpOutageProxy {
  readonly port: number;
  readonly down: boolean;
  /** Rejects new connections and drops existing ones. Idempotent. */
  outage(): Promise<void>;
  /** Accepts connections again on the same port. Idempotent. */
  restore(): Promise<void>;
  /** Permanently stops the proxy and frees its port. */
  close(): Promise<void>;
}

export async function startTcpOutageProxy(
  targetHost: string,
  targetPort: number,
): Promise<TcpOutageProxy> {
  const active = new Set<net.Socket>();
  let server: net.Server | undefined;
  let port: number | undefined;

  const track = (socket: net.Socket): void => {
    active.add(socket);
    socket.once("close", () => {
      active.delete(socket);
    });
  };

  const listen = (): Promise<net.Server> =>
    new Promise((resolve, reject) => {
      const next = net.createServer((client) => {
        const upstream = net.connect(targetPort, targetHost);
        track(client);
        track(upstream);
        client.on("error", () => upstream.destroy());
        upstream.on("error", () => client.destroy());
        client.on("close", () => upstream.destroy());
        upstream.on("close", () => client.destroy());
        client.pipe(upstream);
        upstream.pipe(client);
      });

      next.once("error", reject);
      next.listen(port ?? 0, "127.0.0.1", () => {
        const address = next.address();

        if (typeof address !== "object" || address === null) {
          next.close();
          reject(new Error("TCP outage proxy did not expose a TCP address"));
          return;
        }

        port = address.port;
        server = next;
        resolve(next);
      });
    });

  const stopListening = async (): Promise<void> => {
    for (const socket of active) {
      socket.destroy();
    }
    active.clear();

    const current = server;
    server = undefined;

    if (current === undefined) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      current.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  };

  await listen();

  return {
    get port(): number {
      if (port === undefined) {
        throw new Error("TCP outage proxy has not bound a port");
      }
      return port;
    },
    get down(): boolean {
      return server === undefined;
    },
    outage: stopListening,
    async restore(): Promise<void> {
      if (server === undefined) {
        await listen();
      }
    },
    close: stopListening,
  };
}
