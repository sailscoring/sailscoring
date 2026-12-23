import net from 'node:net';

/**
 * A relay in front of the test Postgres that can stop answering, for testing
 * what the app does when a pooled connection dies without closing. Every
 * connection open when `goSilent` is called stays open and carries nothing
 * more either way; one opened afterwards works, as with the real thing.
 */
export interface SilentRelay {
  /** The database's URL, through the relay. */
  url: string;
  goSilent: () => void;
  /** Stay silent on new connections too, until `recover` or `reset`. */
  goSilentForGood: () => void;
  /** Go silent for good when a query containing `text` is sent. */
  goSilentOn: (text: string) => void;
  /** Answer on connections opened from now on; the others stay silent. */
  recover: () => void;
  /** Answer again, on new connections: every open one is closed. */
  reset: () => void;
  close: () => Promise<void>;
}

export async function startSilentRelay(databaseUrl: string): Promise<SilentRelay> {
  const target = new URL(databaseUrl);
  const sockets = new Set<net.Socket>();
  /** Set to silence the connections open now. */
  let current = { silent: false };
  let allSilent = false;
  let trigger: string | null = null;

  // Each side closes in its own time: a cancel request is sent and closed in
  // one go, and has to reach the database all the same.
  const server = net.createServer({ allowHalfOpen: true }, (client) => {
    const line = current;
    const upstream = net.connect({
      port: Number(target.port || 5432),
      host: target.hostname,
      allowHalfOpen: true,
    });
    const carries = () => !line.silent && !allSilent;
    client.on('data', (d) => {
      if (trigger !== null && d.includes(trigger)) allSilent = true;
      if (carries()) upstream.write(d);
    });
    upstream.on('data', (d) => carries() && client.write(d));
    for (const [socket, other] of [[client, upstream], [upstream, client]] as const) {
      sockets.add(socket);
      socket.on('error', () => {});
      // Neither side hears of a close over a line that has gone silent.
      socket.on('end', () => carries() && other.end());
      socket.on('close', () => sockets.delete(socket));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const url = new URL(databaseUrl);
  url.hostname = '127.0.0.1';
  url.port = String((server.address() as net.AddressInfo).port);
  const goSilent = () => {
    current.silent = true;
    current = { silent: false };
  };
  const recover = () => {
    goSilent();
    allSilent = false;
    trigger = null;
  };
  return {
    url: url.href,
    goSilent,
    goSilentForGood: () => {
      goSilent();
      allSilent = true;
    },
    goSilentOn: (text) => {
      trigger = text;
    },
    recover,
    reset: () => {
      recover();
      for (const socket of sockets) socket.destroy();
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
