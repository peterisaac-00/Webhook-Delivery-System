import { createServer, type Server } from "node:tls";
import type { Socket } from "node:net";
import type { AddressInfo } from "node:net";

export interface TlsSniRecorder {
  /** Loopback TCP port the recorder is listening on. */
  port: number;
  /** Server names observed in the ClientHello, in connection order. */
  sniNames: string[];
  close(): Promise<void>;
}

/**
 * A loopback TLS server that records the SNI value of each ClientHello. It
 * intentionally presents no certificate: the handshake fails immediately after
 * the server name is observed, which is enough to prove that the delivery
 * client kept the original hostname as TLS SNI while pinning the socket to a
 * validated IP address (D14).
 */
export async function startTlsSniRecorder(): Promise<TlsSniRecorder> {
  const sniNames: string[] = [];
  const sockets = new Set<Socket>();

  const server: Server = createServer(
    {
      SNICallback(servername, callback) {
        sniNames.push(servername);
        callback(null);
      },
    },
    (socket) => {
      socket.on("error", () => undefined);
    },
  );

  server.on("connection", (socket: Socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  server.on("tlsClientError", () => undefined);

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      reject(error);
    };

    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  const { port } = server.address() as AddressInfo;

  return {
    port,
    sniNames,
    close() {
      return new Promise((resolve, reject) => {
        for (const socket of sockets) {
          socket.destroy();
        }

        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}
