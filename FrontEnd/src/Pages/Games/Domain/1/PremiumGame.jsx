import React, { useEffect, useState } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as mui from '@mui/material';
import * as muiStyles from '@mui/material/styles';
import * as router from 'react-router-dom';
import * as axiosInstance from 'axiosInstance';
import * as context from 'Utils/Context';
import * as progressTracker from 'Utils/ProgressTracker';
import { useGameAccessGuard } from './useGameAccessGuard';
import GameLoadingScreen from './GameLoadingScreen';
import BackToGames from './BackToGames';

/**
 * A paid FFC game (Domain 1, levels 3-10).
 *
 * The games' code is not part of this site's bundle. After the server says
 * this player may play the level (useGameAccessGuard), the game's script is
 * loaded from the backend, which checks the login and the purchase again
 * before sending it (BackEnd/Routes/games.js, GET /games/ffc/:file). The
 * script registers its component here; it uses this page's React, MUI,
 * Phaser and login context through window.__ffcHost.
 */

const BACKEND = process.env.REACT_APP_BACKEND_URI || '/';
const loaded = {};

function hostModules(phaser) {
  return {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    '@mui/material': mui,
    '@mui/material/styles': muiStyles,
    'react-router-dom': router,
    phaser,
    axiosInstance,
    'Utils/Context': context,
    'Utils/ProgressTracker': progressTracker,
  };
}

function loadPremiumGame(gameId) {
  if (loaded[gameId]) return loaded[gameId];
  loaded[gameId] = import('phaser').then((phaser) => new Promise((resolve, reject) => {
    const modules = hostModules(phaser);
    window.__ffcHost = {
      assetBase: `${BACKEND}games/ffc/assets/`,
      require(name) {
        if (!(name in modules)) throw new Error(`Module not provided: ${name}`);
        return modules[name];
      },
    };
    const waiting = (window.__ffcPremium && window.__ffcPremium.waiting) || {};
    window.__ffcPremium = {
      waiting,
      register(id, component) {
        const done = waiting[id];
        delete waiting[id];
        if (done) done(component);
      },
    };
    const script = document.createElement('script');
    const fail = () => {
      delete waiting[gameId];
      script.remove();
      reject(new Error('Game could not be loaded'));
    };
    waiting[gameId] = (component) => (component ? resolve(component) : fail());
    script.src = `${BACKEND}games/ffc/game${gameId}.js`;
    script.async = true;
    // Load events run after the script itself; if it didn't register, fail.
    script.onload = () => { if (waiting[gameId]) fail(); };
    script.onerror = fail;
    document.body.appendChild(script);
  }));
  // A failed load (expired login, network) can be retried on the next visit.
  loaded[gameId].catch(() => { delete loaded[gameId]; });
  return loaded[gameId];
}

export default function PremiumGame({ gameId, title }) {
  const { allowed, checking } = useGameAccessGuard(1);
  const [Game, setGame] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!allowed) return undefined;
    let active = true;
    loadPremiumGame(gameId)
      .then((component) => { if (active) setGame(() => component); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [allowed, gameId]);

  if (checking) return <GameLoadingScreen gameTitle={title} />;
  if (!allowed) return null;
  if (failed) {
    return (
      <div style={{ padding: '140px 16px 80px', textAlign: 'center' }}>
        <p style={{ fontSize: 18, marginBottom: 24 }}>
          This game couldn't be loaded. Please check your connection and try again.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center' }}><BackToGames /></div>
      </div>
    );
  }
  if (!Game) return <GameLoadingScreen gameTitle={title} />;
  return <Game />;
}
