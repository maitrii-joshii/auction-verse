import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAuth } from './auth';

/**
 * One shared Socket.IO connection (§6.1): WebSocket-only transport, JWT in the handshake `auth`
 * object. Connected once a token exists and torn down on logout. Socket.IO auto-reconnects; each
 * screen re-joins its room and reloads a snapshot after a reconnect (§9, EC-P4-06).
 */
const SocketContext = createContext<Socket | null>(null);

export function SocketProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const [socket, setSocket] = useState<Socket | null>(null);

  useEffect(() => {
    if (!token) {
      setSocket(null);
      return;
    }
    const s = io({ auth: { token }, transports: ['websocket'] });
    setSocket(s);
    return () => {
      s.close();
      setSocket(null);
    };
  }, [token]);

  return <SocketContext.Provider value={socket}>{children}</SocketContext.Provider>;
}

export function useSocket(): Socket | null {
  return useContext(SocketContext);
}
