/**
 * TrackStories — Google Cast Web Sender Controller (Chromecast / Google TV / Smart Speakers)
 *
 * Uses official Google Cast Application Framework (CAF):
 * - cast.framework.CastContext
 * - cast.framework.CastSession
 * - cast.framework.RemotePlayer
 * - cast.framework.RemotePlayerController
 * - chrome.cast.media.MediaInfo / MusicTrackMediaMetadata / LoadRequest
 * - DEFAULT_MEDIA_RECEIVER_APP_ID
 */
(function initTrackStoriesGoogleCast() {
  if (typeof window === 'undefined' || window.TrackStoriesCast) return;

  const state = {
    sdkAvailable: false,
    initialized: false,
    isConnected: false,
    deviceName: '',
    lastRemoteTime: 0,
    lastRemotePaused: false,
    lastMediaUrl: '',
    castContext: null,
    remotePlayer: null,
    remoteController: null,
  };

  function toAbsoluteUrl(url) {
    if (!url) return '';
    try {
      return new URL(url, window.location.origin).href;
    } catch (_) {
      return url;
    }
  }

  function guessContentType(url) {
    const clean = String(url || '').split('?')[0].toLowerCase();
    if (clean.endsWith('.wav')) return 'audio/wav';
    if (clean.endsWith('.ogg') || clean.endsWith('.opus')) return 'audio/ogg';
    if (clean.endsWith('.m4a') || clean.endsWith('.aac')) return 'audio/mp4';
    if (clean.endsWith('.m3u8')) return 'application/x-mpegURL';
    return 'audio/mpeg';
  }

  function formatTimeSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? '0' : ''}${r}`;
  }

  function updateCastBanner(visible, text) {
    const banner = document.getElementById('castStatusBanner');
    const label = document.getElementById('castStatusText');
    if (!banner || !label) return;
    if (visible && text) {
      label.textContent = text;
      banner.classList.add('visible');
    } else {
      banner.classList.remove('visible');
    }
  }

  function getActiveLocalMedia() {
    const audioEl = document.getElementById('spotifyAudio');
    const titleEl = document.getElementById('barTitle');
    const artistEl = document.getElementById('barArtist');
    const thumbEl = document.getElementById('barThumbImg');

    const title = (titleEl && titleEl.textContent || 'TrackStories').trim();
    const artist = (artistEl && artistEl.textContent || 'DJ Fred • TrackStories').trim();
    const cover = toAbsoluteUrl(thumbEl && thumbEl.getAttribute('src') ? thumbEl.src : 'img/trackstories_playlist_cover.png');

    // 1. Active HTML5 audio (Podcasts, Documentaries, Direct MP3s)
    if (audioEl && (audioEl.currentSrc || audioEl.src)) {
      const src = audioEl.currentSrc || audioEl.src;
      if (src && !src.startsWith('data:')) {
        return {
          url: toAbsoluteUrl(src),
          currentTime: audioEl.currentTime || 0,
          autoplay: !audioEl.paused,
          title,
          artist,
          cover,
          sourceEl: audioEl,
        };
      }
    }

    // 2. Fallback: active DJ Fred track voice narration MP3 if available
    try {
      if (typeof isDjFredActive !== 'undefined' && isDjFredActive && typeof djFredQueue !== 'undefined' && typeof djFredIndex !== 'undefined') {
        const item = djFredQueue[djFredIndex];
        if (item && (item.audioUrl || item.voiceAudioUrl)) {
          return {
            url: toAbsoluteUrl(item.audioUrl || item.voiceAudioUrl),
            currentTime: 0,
            autoplay: true,
            title: item.songTitle || item.title || title,
            artist: item.bandName || artist,
            cover: toAbsoluteUrl(item.cover || cover),
            sourceEl: audioEl || null,
          };
        }
      }
    } catch (_) {}

    return null;
  }

  async function loadMediaOnCast(media) {
    if (!state.castContext || !media || !media.url) return false;
    const session = state.castContext.getCurrentSession();
    if (!session) return false;

    try {
      const mediaInfo = new chrome.cast.media.MediaInfo(media.url, guessContentType(media.url));
      const metadata = new chrome.cast.media.MusicTrackMediaMetadata();
      metadata.title = media.title || 'TrackStories';
      metadata.artist = media.artist || 'TrackStories';
      if (media.cover) {
        metadata.images = [new chrome.cast.Image(media.cover)];
      }
      mediaInfo.metadata = metadata;
      mediaInfo.streamType = chrome.cast.media.StreamType.BUFFERED;

      const request = new chrome.cast.media.LoadRequest(mediaInfo);
      request.currentTime = Math.max(0, Number(media.currentTime) || 0);
      request.autoplay = media.autoplay !== false;

      await session.loadMedia(request);
      state.lastMediaUrl = media.url;

      // Stop local playback ONLY after remote load confirmation to avoid duplicate audio
      if (media.sourceEl && !media.sourceEl.paused) {
        try { media.sourceEl.pause(); } catch (_) {}
      }
      if (typeof GlobalAudioPlayer !== 'undefined' && typeof GlobalAudioPlayer.stopSpotifySdk === 'function') {
        try { GlobalAudioPlayer.stopSpotifySdk(); } catch (_) {}
      }

      syncUiFromRemote();
      return true;
    } catch (err) {
      console.warn('[Google Cast] Error loading media on receiver:', err);
      if (typeof showAppToast === 'function') {
        showAppToast({
          title: 'Error al enviar a Chromecast',
          desc: 'No se pudo cargar este audio en el dispositivo seleccionado.',
          type: 'error',
          icon: '📡',
          duration: 4000,
        });
      }
      return false;
    }
  }

  function syncUiFromRemote() {
    if (!state.isConnected || !state.remotePlayer) return;
    const rp = state.remotePlayer;

    state.lastRemoteTime = rp.currentTime || 0;
    state.lastRemotePaused = Boolean(rp.isPaused);

    // Sync play/pause UI
    if (typeof updatePlayUI === 'function') {
      updatePlayUI(!rp.isPaused);
    }

    // Sync progress bar & time labels
    const dur = rp.duration || 0;
    const cur = rp.currentTime || 0;
    if (dur > 0) {
      const pct = Math.min(100, Math.max(0, (cur / dur) * 100));
      const spFill = document.getElementById('spotifyProgressFill');
      const miniFill = document.getElementById('miniProgressFill');
      const curEl = document.getElementById('barTimeCurrent');
      const totEl = document.getElementById('barTimeTotal');
      if (spFill) spFill.style.width = `${pct}%`;
      if (miniFill) miniFill.style.width = `${pct}%`;
      if (curEl) curEl.textContent = formatTimeSec(cur);
      if (totEl) totEl.textContent = formatTimeSec(dur);
    }

    // Sync volume bar
    const volFill = document.getElementById('volumeFill');
    if (volFill && typeof rp.volumeLevel === 'number') {
      volFill.style.width = `${Math.round((rp.isMuted ? 0 : rp.volumeLevel) * 100)}%`;
    }
  }

  function handleSessionConnected(session) {
    state.isConnected = true;
    const dev = session && session.getCastDevice ? session.getCastDevice() : null;
    state.deviceName = (dev && dev.friendlyName) ? dev.friendlyName : 'Chromecast';
    updateCastBanner(true, `Reproduciendo en ${state.deviceName}`);

    // Transfer current local media if something is active
    const localMedia = getActiveLocalMedia();
    if (localMedia) {
      loadMediaOnCast(localMedia);
    } else if (typeof showAppToast === 'function') {
      showAppToast({
        title: `Conectado a ${state.deviceName}`,
        desc: 'Selecciona un podcast o pista de audio para enviarlo a tu dispositivo.',
        type: 'info',
        icon: '📺',
        duration: 4000,
      });
    }
  }

  function handleSessionDisconnected() {
    const resumeTime = state.lastRemoteTime || 0;
    const shouldResume = !state.lastRemotePaused && Boolean(state.lastMediaUrl);
    const resumeUrl = state.lastMediaUrl;

    state.isConnected = false;
    state.deviceName = '';
    updateCastBanner(false, '');

    // Recover local playback from last known remote position
    const audioEl = document.getElementById('spotifyAudio');
    if (audioEl && resumeUrl && resumeTime > 0) {
      try {
        if (toAbsoluteUrl(audioEl.currentSrc || audioEl.src) !== resumeUrl) {
          audioEl.src = resumeUrl;
        }
        audioEl.currentTime = resumeTime;
        if (shouldResume) {
          audioEl.play().catch(() => {});
          if (typeof updatePlayUI === 'function') updatePlayUI(true);
        }
      } catch (_) {}
    }
  }

  function hookLocalPlayerControls() {
    if (typeof GlobalAudioPlayer === 'undefined' || GlobalAudioPlayer._castHooked) return;
    GlobalAudioPlayer._castHooked = true;

    // 1. Intercept HTML5 audio playback -> send directly to Cast while connected
    const origPlayHtml = GlobalAudioPlayer.playViaHtmlAudio;
    if (typeof origPlayHtml === 'function') {
      GlobalAudioPlayer.playViaHtmlAudio = function(srcUrl, seqToken) {
        if (state.isConnected && srcUrl) {
          const titleEl = document.getElementById('barTitle');
          const artistEl = document.getElementById('barArtist');
          const thumbEl = document.getElementById('barThumbImg');
          loadMediaOnCast({
            url: toAbsoluteUrl(srcUrl),
            currentTime: 0,
            autoplay: true,
            title: (titleEl && titleEl.textContent || 'TrackStories').trim(),
            artist: (artistEl && artistEl.textContent || 'TrackStories').trim(),
            cover: toAbsoluteUrl(thumbEl && thumbEl.src ? thumbEl.src : 'img/trackstories_playlist_cover.png'),
            sourceEl: document.getElementById('spotifyAudio'),
          });
          return;
        }
        return origPlayHtml.apply(this, arguments);
      };
    }

    // 2. Intercept Play/Pause toggle -> control remote player
    const origToggle = GlobalAudioPlayer.togglePlay;
    if (typeof origToggle === 'function') {
      GlobalAudioPlayer.togglePlay = function() {
        if (state.isConnected && state.remoteController && state.remotePlayer && state.remotePlayer.isMediaLoaded) {
          state.remoteController.playOrPause();
          return;
        }
        return origToggle.apply(this, arguments);
      };
    }

    // 3. Intercept Seek -> seek on remote player
    const origSeek = GlobalAudioPlayer.seekTo;
    if (typeof origSeek === 'function') {
      GlobalAudioPlayer.seekTo = function(ratio) {
        if (state.isConnected && state.remoteController && state.remotePlayer && state.remotePlayer.canSeek) {
          state.remotePlayer.currentTime = Math.max(0, Math.min(1, ratio)) * (state.remotePlayer.duration || 0);
          state.remoteController.seek();
          return;
        }
        return origSeek.apply(this, arguments);
      };
    }

    // 4. Intercept Mute button
    const muteBtn = document.getElementById('btnMuteToggle');
    if (muteBtn) {
      muteBtn.addEventListener('click', (e) => {
        if (state.isConnected && state.remoteController && state.remotePlayer && state.remotePlayer.canControlVolume) {
          e.stopImmediatePropagation();
          state.remoteController.muteOrUnmute();
        }
      }, true);
    }

    // 5. Intercept Volume bar click
    const volBar = document.getElementById('volumeBar');
    if (volBar) {
      volBar.addEventListener('click', (e) => {
        if (state.isConnected && state.remoteController && state.remotePlayer && state.remotePlayer.canControlVolume) {
          e.stopImmediatePropagation();
          const rect = volBar.getBoundingClientRect();
          const level = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
          state.remotePlayer.volumeLevel = level;
          state.remoteController.setVolumeLevel();
        }
      }, true);
    }

    // 6. Disconnect button inside discrete Cast status banner
    const discBtn = document.getElementById('castDisconnectBtn');
    if (discBtn) {
      discBtn.addEventListener('click', () => {
        if (state.castContext) {
          state.castContext.endCurrentSession(true);
        }
      });
    }
  }

  function initializeCastFramework() {
    if (state.initialized || !window.cast || !window.cast.framework) return;
    state.initialized = true;
    state.sdkAvailable = true;

    const ctx = cast.framework.CastContext.getInstance();
    ctx.setOptions({
      receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
      autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED,
    });

    const rp = new cast.framework.RemotePlayer();
    const rc = new cast.framework.RemotePlayerController(rp);

    state.castContext = ctx;
    state.remotePlayer = rp;
    state.remoteController = rc;

    ctx.addEventListener(
      cast.framework.CastContextEventType.SESSION_STATE_CHANGED,
      (event) => {
        const s = event.sessionState;
        if (
          s === cast.framework.SessionState.SESSION_STARTED ||
          s === cast.framework.SessionState.SESSION_RESUMED
        ) {
          handleSessionConnected(event.session || ctx.getCurrentSession());
        } else if (s === cast.framework.SessionState.SESSION_ENDED) {
          handleSessionDisconnected();
        }
      }
    );

    const RCE = cast.framework.RemotePlayerEventType;
    [
      RCE.IS_PAUSED_CHANGED,
      RCE.CURRENT_TIME_CHANGED,
      RCE.DURATION_CHANGED,
      RCE.VOLUME_LEVEL_CHANGED,
      RCE.IS_MUTED_CHANGED,
      RCE.MEDIA_INFO_CHANGED,
    ].forEach((evType) => {
      rc.addEventListener(evType, () => syncUiFromRemote());
    });

    hookLocalPlayerControls();

    // Auto-reconnect if a session is already active
    const existing = ctx.getCurrentSession();
    if (existing) {
      handleSessionConnected(existing);
    }
  }

  window.__onGCastApiAvailable = function(isAvailable) {
    if (isAvailable) {
      initializeCastFramework();
    }
  };

  // Expose public API
  window.TrackStoriesCast = {
    isAvailable: () => state.sdkAvailable,
    isConnected: () => state.isConnected,
    getDeviceName: () => state.deviceName,
    castMedia: loadMediaOnCast,
    disconnect: () => state.castContext && state.castContext.endCurrentSession(true),
  };

  // Load official Google Cast Web Sender SDK asynchronously
  if (!document.getElementById('google-cast-sender-sdk')) {
    const s = document.createElement('script');
    s.id = 'google-cast-sender-sdk';
    s.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
    s.async = true;
    document.head.appendChild(s);
  }
})();
