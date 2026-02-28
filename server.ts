import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";
import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc, setDoc, onSnapshot } from "firebase/firestore";

// Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyCV7xvHceicz5s-pUEmDn2veQn8peDoa-M",
  authDomain: "tv-controller-remot.firebaseapp.com",
  projectId: "tv-controller-remot",
  storageBucket: "tv-controller-remot.firebasestorage.app",
  messagingSenderId: "1025144374360",
  appId: "1:1025144374360:web:39a5bd2553bf14dd3c762d",
  measurementId: "G-5QNB215H0B"
};

const firebaseApp = initializeApp(firebaseConfig);
const db = getFirestore(firebaseApp);

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
    },
  });

  const PORT = 3000;

  // Multi-user state management
  const userStates = new Map<string, any>();

  // Helper to get or create state for a user
  const getUserState = async (userId: string) => {
    if (userStates.has(userId)) {
      return userStates.get(userId);
    }

    // Try loading from Firestore
    try {
      const docRef = doc(db, "tv_states", userId);
      const docSnap = await getDoc(docRef);
      let state;
      if (docSnap.exists()) {
        state = docSnap.data();
      } else {
        state = {
          isOn: false,
          temperature: 25,
          fanOn: false,
          lastUpdate: new Date().toISOString(),
          userId: userId
        };
        try {
          await setDoc(docRef, state);
        } catch (e) {
          console.warn(`Could not save initial state for ${userId} to Firestore (likely permissions). Using local memory.`);
        }
      }
      userStates.set(userId, state);
      return state;
    } catch (error) {
      console.warn(`Firestore access failed for user ${userId} (Missing permissions). Falling back to local memory simulation.`);
      const fallbackState = {
        isOn: false,
        temperature: 25,
        fanOn: false,
        lastUpdate: new Date().toISOString(),
        userId: userId
      };
      userStates.set(userId, fallbackState);
      return fallbackState;
    }
  };

  // Simulation Logic for all active users
  setInterval(async () => {
    for (const [userId, state] of userStates.entries()) {
      if (state.isOn) {
        state.temperature += Math.random() * 0.5;
        if (state.temperature > 30) state.fanOn = true;
        if (state.fanOn) state.temperature -= Math.random() * 0.8;
        if (state.temperature < 28 && state.fanOn) state.fanOn = false;
      } else {
        if (state.temperature > 22) state.temperature -= Math.random() * 0.3;
        state.fanOn = false;
      }

      state.temperature = Math.max(20, Math.min(100, state.temperature));
      state.lastUpdate = new Date().toISOString();
      
      // Emit only to the specific user's room
      io.to(userId).emit("status_update", state);

      // Periodically persist to Firestore
      if (Math.random() < 0.1) {
        try {
          await setDoc(doc(db, "tv_states", userId), state);
        } catch (error) {
          console.error(`Error persisting state for ${userId}:`, error);
        }
      }
    }
  }, 2000);

  io.on("connection", (socket) => {
    console.log("Client connected");

    socket.on("identify", async (userId: string) => {
      if (!userId) return;
      socket.join(userId);
      const state = await getUserState(userId);
      if (state) {
        socket.emit("status_update", state);
      }
    });

    socket.on("toggle_tv", async (userId: string) => {
      if (!userId) return;
      const state = userStates.get(userId);
      if (state) {
        state.isOn = !state.isOn;
        state.lastUpdate = new Date().toISOString();
        io.to(userId).emit("status_update", state);
        
        try {
          await setDoc(doc(db, "tv_states", userId), state);
        } catch (error) {
          console.error(`Error persisting toggle for ${userId}:`, error);
        }
      }
    });

    socket.on("disconnect", () => {
      console.log("Client disconnected");
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(process.cwd(), "dist", "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
