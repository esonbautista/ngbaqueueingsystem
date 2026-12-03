const DISPLAY_STORAGE_KEY = "newGuideBadmintonAcademyPublicDisplay";
const DISPLAY_CHANNEL_NAME = "newGuideBadmintonAcademyDisplaySync";
const SOUND_PREFERENCES_KEY = "newGuideBadmintonAcademyDisplaySound";
const ALLOWED_STATUSES = new Set(["PLAYING", "AVAILABLE", "RESERVED", "MAINTENANCE"]);
const SOUND_TYPES = [
    "new-game",
    "next-players",
    "court-assignment",
    "player-replaced",
    "game-completed",
    "reservation-called",
    "reservation-added",
    "reservation-next"
];
const SOUND_LABELS = {
    "new-game": "NEW GAME STARTED!",
    "next-players": "NEXT PLAYERS!",
    "court-assignment": "COURT ASSIGNED!",
    "player-replaced": "PLAYER REPLACED!",
    "game-completed": "GAME FINISH SOUND",
    "reservation-called": "RESERVATION CALLED!",
    "reservation-added": "NEW RESERVATION ADDED!",
    "reservation-next": "NEXT RESERVATION!"
};
const DEFAULT_SOUND_PREFERENCES = {
    enabled: true,
    volume: 0.65,
    effects: {
        "new-game": 0.8,
        "next-players": 0.72,
        "court-assignment": 0.55,
        "player-replaced": 0.75,
        "game-completed": 0.8,
        "reservation-called": 0.85,
        "reservation-added": 0.7,
        "reservation-next": 0.85
    }
};

let displayChannel = null;
let latestSnapshot = null;
let displayAudioContext = null;
let displayMasterGain = null;
let displayEffectGainNodes = {};
let displaySoundEnabled = DEFAULT_SOUND_PREFERENCES.enabled;
let displaySoundVolume = DEFAULT_SOUND_PREFERENCES.volume;
let displayEffectVolumes = { ...DEFAULT_SOUND_PREFERENCES.effects };
let displayAudioWasActivated = false;
let soundQueue = [];
let activeVoices = new Set();
let processedSoundEventIds = new Set();
let soundQueueTimer = null;

function isPlayerName(value) {
    return typeof value === "string" && value.trim().length > 0;
}

function normalizeSnapshot(value) {
    if (
        !value ||
        value.version !== 1 ||
        !Array.isArray(value.courts) ||
        !value.nextGroup ||
        !Array.isArray(value.nextGroup.players)
    ) {
        return null;
    }

    const updatedTime = Date.parse(value.updatedAt);
    if (!Number.isFinite(updatedTime)) return null;

    const courts = value.courts
        .filter(court =>
            court &&
            Number.isInteger(court.number) &&
            court.number > 0 &&
            ALLOWED_STATUSES.has(court.status)
        )
        .map(court => ({
            number: court.number,
            status: court.status,
            players: Array.isArray(court.players)
                ? court.players.filter(isPlayerName).slice(0, 4)
                : [],
            startedAt: typeof court.startedAt === "string" &&
                Number.isFinite(Date.parse(court.startedAt))
                ? court.startedAt
                : null,
            reservedPlayers: Array.isArray(court.reservedPlayers)
                ? court.reservedPlayers.filter(isPlayerName).slice(0, 4)
                : []
        }));

    return {
        updatedAt: new Date(updatedTime).toISOString(),
        courts,
        nextGroup: {
            players: value.nextGroup.players.filter(isPlayerName).slice(0, 4),
            source: ["reservation", "selected", "queue"].includes(value.nextGroup.source)
                ? value.nextGroup.source
                : "none"
        },
        rankings: Array.isArray(value.rankings)
            ? value.rankings
                .filter(player =>
                    player &&
                    isPlayerName(player.name) &&
                    Number.isInteger(player.rank) &&
                    player.rank > 0 &&
                    Number.isFinite(player.games) &&
                    player.games >= 0
                )
                .slice(0, 3)
                .map(player => ({
                    name: player.name.trim(),
                    rank: player.rank,
                    games: player.games
                }))
            : [],
        nextCourtNumber: Number.isInteger(value.nextCourtNumber) && value.nextCourtNumber > 0
            ? value.nextCourtNumber
            : null,
        soundEvents: Array.isArray(value.soundEvents)
            ? value.soundEvents
                .filter(event =>
                    event &&
                    typeof event.id === "string" &&
                    SOUND_TYPES.includes(event.type)
                )
                .map(event => ({
                    id: event.id,
                    type: event.type,
                    courtNumber: Number.isInteger(event.courtNumber) && event.courtNumber > 0
                        ? event.courtNumber
                        : null
                }))
            : [],
        reservations: (() => {
            const ids = new Set();
            return (Array.isArray(value.reservations) ? value.reservations : [])
                .filter(reservation =>
                    reservation &&
                    typeof reservation.id === "string" &&
                    reservation.id.length > 0 &&
                    Array.isArray(reservation.players) &&
                    !["CANCELLED", "COMPLETED"].includes(
                        String(reservation.status || "").toUpperCase()
                    )
                )
                .map(reservation => {
                    const players = [];
                    const names = new Set();
                    reservation.players.filter(isPlayerName).forEach(name => {
                        const key = name.trim().toLocaleLowerCase();
                        if (!names.has(key)) {
                            names.add(key);
                            players.push(name.trim());
                        }
                    });
                    return {
                        id: reservation.id,
                        players: players.slice(0, 4),
                        createdAt: typeof reservation.createdAt === "string" &&
                            Number.isFinite(Date.parse(reservation.createdAt))
                            ? reservation.createdAt
                            : null,
                        status: reservation.status === "NEXT" ? "NEXT" : "WAITING",
                        courtNumber: Number.isInteger(reservation.courtNumber) &&
                            reservation.courtNumber > 0
                            ? reservation.courtNumber
                            : null
                    };
                })
                .filter(reservation => {
                    if (reservation.players.length === 0 || ids.has(reservation.id)) return false;
                    ids.add(reservation.id);
                    return true;
                });
        })()
    };
}

function readSoundPreferences(serialized) {
    if (!serialized) return null;

    try {
        const preferences = typeof serialized === "string"
            ? JSON.parse(serialized)
            : serialized;
        if (
            !preferences ||
            typeof preferences.enabled !== "boolean" ||
            !Number.isFinite(Number(preferences.volume))
        ) {
            return null;
        }

        const effects = { ...DEFAULT_SOUND_PREFERENCES.effects };
        if (preferences.effects && typeof preferences.effects === "object") {
            SOUND_TYPES.forEach(type => {
                if (Number.isFinite(Number(preferences.effects[type]))) {
                    effects[type] = Math.max(0, Math.min(1, Number(preferences.effects[type])));
                }
            });
        }

        return {
            enabled: preferences.enabled,
            volume: Math.max(0, Math.min(1, Number(preferences.volume))),
            effects,
            activated: preferences.activated === true
        };
    } catch (error) {
        console.error("Unable to read saved display sound preferences:", error);
        return null;
    }
}

function updateSoundControls() {
    const toggle = document.getElementById("displaySoundToggle");
    const volume = document.getElementById("displaySoundVolume");
    const volumeValue = document.getElementById("displaySoundVolumeValue");
    const settingLabel = document.getElementById("soundSettingLabel");
    const activationButton = document.getElementById("enableDisplaySound");
    const muteButton = document.getElementById("displayMuteSound");

    if (toggle) toggle.checked = displaySoundEnabled;
    if (volume) volume.value = String(Math.round(displaySoundVolume * 100));
    if (volumeValue) volumeValue.textContent = Math.round(displaySoundVolume * 100) + "%";
    SOUND_TYPES.forEach(type => {
        const slider = document.getElementById("soundEffect-" + type);
        const output = document.getElementById("soundEffectValue-" + type);
        if (slider) slider.value = String(Math.round(displayEffectVolumes[type] * 100));
        if (output) output.textContent = Math.round(displayEffectVolumes[type] * 100) + "%";
    });
    if (settingLabel) {
        settingLabel.textContent = displaySoundEnabled ? "ON" : "OFF";
        settingLabel.classList.toggle("is-off", !displaySoundEnabled);
    }
    if (activationButton) {
        activationButton.hidden = !displaySoundEnabled ||
            Boolean(displayAudioContext && displayAudioContext.state === "running");
    }
    if (muteButton) muteButton.textContent = displaySoundEnabled ? "Mute" : "Unmute";
    if (displayMasterGain && displayAudioContext) {
        displayMasterGain.gain.setTargetAtTime(
            displaySoundEnabled ? displaySoundVolume : 0,
            displayAudioContext.currentTime,
            0.015
        );
    }
    SOUND_TYPES.forEach(type => {
        const node = displayEffectGainNodes[type];
        if (node && displayAudioContext) {
            node.gain.setTargetAtTime(displayEffectVolumes[type], displayAudioContext.currentTime, 0.015);
        }
    });

    if (!displaySoundEnabled) {
        setDisplaySoundStatus("Sound is muted. Visual notifications remain active.");
    } else if (displayAudioContext && displayAudioContext.state === "running") {
        setDisplaySoundStatus("Sound effects are on.");
    } else if (displayAudioWasActivated) {
        setDisplaySoundStatus("Audio was enabled before. Enable sound again if this browser requires it.");
    } else {
        setDisplaySoundStatus("Sound is on. Enable sound to activate audio in this display.");
    }
}

function setDisplaySoundStatus(message) {
    const status = document.getElementById("displaySoundStatus");
    if (status) status.textContent = message;
}

function saveSoundPreferences() {
    try {
        localStorage.setItem(SOUND_PREFERENCES_KEY, JSON.stringify({
            enabled: displaySoundEnabled,
            volume: displaySoundVolume,
            effects: displayEffectVolumes,
            activated: displayAudioWasActivated
        }));
        return true;
    } catch (error) {
        console.error("Unable to save display sound preferences:", error);
        setDisplaySoundStatus("Unable to save sound preferences in this browser.");
        return false;
    }
}

async function activateDisplayAudio() {
    if (!displaySoundEnabled) return false;

    try {
        if (!displayAudioContext) {
            const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextConstructor) {
                setDisplaySoundStatus("Web Audio is not available in this browser.");
                return false;
            }
            displayAudioContext = new AudioContextConstructor();
            displayAudioContext.addEventListener("statechange", updateSoundControls);
            displayMasterGain = displayAudioContext.createGain();
            displayMasterGain.gain.value = displaySoundEnabled ? displaySoundVolume : 0;
            displayMasterGain.connect(displayAudioContext.destination);
            SOUND_TYPES.forEach(type => {
                const node = displayAudioContext.createGain();
                node.gain.value = displayEffectVolumes[type];
                node.connect(displayMasterGain);
                displayEffectGainNodes[type] = node;
            });
        }

        if (displayAudioContext.state === "suspended") {
            await displayAudioContext.resume();
        }

        if (displayAudioContext.state !== "running") {
            setDisplaySoundStatus("The browser has not activated audio. Select Enable sound to try again.");
            return false;
        }

        displayAudioWasActivated = true;
        updateSoundControls();
        saveSoundPreferences();
        return true;
    } catch (error) {
        console.error("Unable to activate live display audio:", error);
        setDisplaySoundStatus("Audio could not be activated. Try the Test sound button.");
        return false;
    }
}

function stopAllDisplaySounds() {
    soundQueue = [];
    isSoundQueuePlaying = false;
    if (soundQueueTimer !== null) {
        window.clearTimeout(soundQueueTimer);
        soundQueueTimer = null;
    }

    activeVoices.forEach(voice => {
        try {
            voice.gain.gain.cancelScheduledValues(displayAudioContext.currentTime);
            voice.gain.gain.setValueAtTime(0, displayAudioContext.currentTime);
            voice.oscillator.stop();
        } catch (error) {
            if (error.name !== "InvalidStateError") {
                console.error("Unable to stop a live display sound:", error);
            }
        }
    });
    activeVoices.clear();
}

function playTone(frequency, startTime, duration, waveform, volumeScale, soundType) {
    const oscillator = displayAudioContext.createOscillator();
    const gain = displayAudioContext.createGain();
    const voice = { oscillator, gain };
    const peak = Math.min(1, volumeScale * 2);

    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(frequency, startTime);
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), startTime + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    oscillator.connect(gain);
    gain.connect(displayEffectGainNodes[soundType]);
    oscillator.start(startTime);
    oscillator.stop(startTime + duration + 0.02);
    activeVoices.add(voice);
    oscillator.onended = () => activeVoices.delete(voice);
}

function playDisplaySound(soundType) {
    if (!displaySoundEnabled || displaySoundVolume === 0 || !SOUND_TYPES.includes(soundType)) return 0;
    if (displayEffectVolumes[soundType] === 0) return 0;
    if (!displayAudioContext || displayAudioContext.state !== "running") {
        setDisplaySoundStatus("Sound is on. Enable sound to activate audio in this display.");
        return 0;
    }

    const now = displayAudioContext.currentTime;
    let tones = [];
    if (soundType === "new-game") {
        tones = [[587.33, 0, 0.2, "triangle", 0.18], [739.99, 0.13, 0.2, "triangle", 0.18], [880, 0.26, 0.28, "triangle", 0.2]];
    } else if (soundType === "next-players") {
        tones = [[659.25, 0, 0.14, "sine", 0.2], [880, 0.16, 0.18, "sine", 0.2]];
    } else if (soundType === "court-assignment") {
        tones = [[740, 0, 0.12, "sine", 0.15]];
    } else if (soundType === "player-replaced") {
        tones = [[784, 0, 0.12, "triangle", 0.17], [587.33, 0.14, 0.2, "sine", 0.17]];
    } else if (soundType === "game-completed") {
        tones = [[659.25, 0, 0.14, "sine", 0.18], [523.25, 0.16, 0.24, "sine", 0.18]];
    } else if (soundType === "reservation-called") {
        tones = [[880, 0, 0.12, "triangle", 0.18], [1046.5, 0.15, 0.2, "triangle", 0.18]];
    } else if (soundType === "reservation-added") {
        tones = [[659.25, 0, 0.13, "sine", 0.16], [783.99, 0.15, 0.18, "sine", 0.16]];
    } else if (soundType === "reservation-next") {
        tones = [[783.99, 0, 0.12, "triangle", 0.18], [987.77, 0.14, 0.2, "triangle", 0.18]];
    }

    tones.forEach(([frequency, offset, duration, waveform, scale]) => {
        playTone(frequency, now + offset, duration, waveform, scale, soundType);
    });
    return tones.reduce((longest, tone) => Math.max(longest, tone[1] + tone[2] + 0.02), 0);
}

function getLineupSignature(names) {
    return JSON.stringify(
        names
            .filter(isPlayerName)
            .map(name => name.trim().toLocaleLowerCase())
            .sort()
    );
}

function getAssignedCourtPlayers(court) {
    if (court.players.length === 4) return court.players;
    if (court.reservedPlayers.length === 4) return court.reservedPlayers;
    return [];
}

function detectSnapshotSoundEvents(previous, current) {
    const events = [];
    const previousCourts = new Map(
        previous.courts.map(court => [court.number, court])
    );

    current.courts.forEach(court => {
        const previousCourt = previousCourts.get(court.number);
        const assignedPlayers = getAssignedCourtPlayers(court);
        const previousAssignedPlayers = previousCourt
            ? getAssignedCourtPlayers(previousCourt)
            : [];
        if (
            court.status === "RESERVED" &&
            assignedPlayers.length === 4 &&
            getLineupSignature(previousAssignedPlayers) !== getLineupSignature(assignedPlayers)
        ) {
            events.push({
                id: "court-assignment:" + current.updatedAt + ":" + court.number,
                type: "court-assignment",
                courtNumber: court.number
            });
        }
    });

    const previousReservationId = previous.reservations.length > 0
        ? previous.reservations[0].id
        : null;
    const currentReservationId = current.reservations.length > 0
        ? current.reservations[0].id
        : null;
    if (
        previousReservationId &&
        currentReservationId &&
        previousReservationId !== currentReservationId
    ) {
        events.push({
            id: "reservation-next:" + current.updatedAt + ":" + currentReservationId,
            type: "reservation-next",
            courtNumber: current.reservations[0].courtNumber
        });
    }

    const nextPlayersAppeared = current.nextGroup.players.length > 0 &&
        getLineupSignature(previous.nextGroup.players) !==
            getLineupSignature(current.nextGroup.players);
    if (nextPlayersAppeared && current.nextGroup.source !== "reservation") {
        events.push({
            id: "next-players:" + current.updatedAt + ":" + getLineupSignature(current.nextGroup.players),
            type: "next-players",
            courtNumber: current.nextCourtNumber
        });
    }
    return events;
}

let isSoundQueuePlaying = false;

function runSoundQueue() {
    if (isSoundQueuePlaying || soundQueue.length === 0 || !displaySoundEnabled) return;
    const event = soundQueue.shift();
    const duration = playDisplaySound(event.type);
    if (duration <= 0) return;

    isSoundQueuePlaying = true;
    soundQueueTimer = window.setTimeout(() => {
        soundQueueTimer = null;
        isSoundQueuePlaying = false;
        runSoundQueue();
    }, duration * 1000 + 100);
}

function playSnapshotSoundEvents(events) {
    events.forEach(event => {
        if (!event || !SOUND_TYPES.includes(event.type) || processedSoundEventIds.has(event.id)) return;
        processedSoundEventIds.add(event.id);
        if (processedSoundEventIds.size > 200) {
            processedSoundEventIds.delete(processedSoundEventIds.values().next().value);
        }

        if (displaySoundEnabled && soundQueue.length < 20) {
            soundQueue.push(event);
        }
    });
    runSoundQueue();
}

function initializeDisplaySound() {
    try {
        const saved = readSoundPreferences(localStorage.getItem(SOUND_PREFERENCES_KEY));
        if (saved) {
            displaySoundEnabled = saved.enabled;
            displaySoundVolume = saved.volume;
            displayEffectVolumes = saved.effects;
            displayAudioWasActivated = saved.activated;
        }
    } catch (error) {
        console.error("Unable to load display sound preferences:", error);
    }

    const toggle = document.getElementById("displaySoundToggle");
    const volume = document.getElementById("displaySoundVolume");
    const testButton = document.getElementById("displayTestSound");
    const testType = document.getElementById("displayTestSoundType");
    const activationButton = document.getElementById("enableDisplaySound");
    const muteButton = document.getElementById("displayMuteSound");
    const restoreButton = document.getElementById("restoreSoundDefaults");
    const effectControls = document.getElementById("soundEffectControls");

    SOUND_TYPES.forEach(type => {
        const row = document.createElement("label");
        row.className = "sound-effect-row";
        row.htmlFor = "soundEffect-" + type;
        row.appendChild(createTextElement("span", "", SOUND_LABELS[type].replace(/[🏸!]/g, "").trim()));

        const slider = document.createElement("input");
        slider.type = "range";
        slider.id = "soundEffect-" + type;
        slider.min = "0";
        slider.max = "100";
        slider.value = String(Math.round(displayEffectVolumes[type] * 100));

        const output = createTextElement("output", "", Math.round(displayEffectVolumes[type] * 100) + "%");
        output.id = "soundEffectValue-" + type;
        output.htmlFor = slider.id;
        slider.addEventListener("input", () => {
            displayEffectVolumes[type] = Math.max(0, Math.min(1, Number(slider.value) / 100));
            output.textContent = Math.round(displayEffectVolumes[type] * 100) + "%";
            updateSoundControls();
            saveSoundPreferences();
        });
        row.append(slider, output);
        if (effectControls) effectControls.appendChild(row);
    });

    if (toggle) {
        toggle.addEventListener("change", () => {
            displaySoundEnabled = toggle.checked;
            if (!displaySoundEnabled) stopAllDisplaySounds();
            updateSoundControls();
            saveSoundPreferences();
        });
    }

    if (volume) {
        volume.addEventListener("input", () => {
            displaySoundVolume = Math.max(0, Math.min(1, Number(volume.value) / 100));
            updateSoundControls();
            saveSoundPreferences();
        });
    }

    if (testButton) {
        testButton.addEventListener("click", async () => {
            if (!displaySoundEnabled) {
                setDisplaySoundStatus("Turn sound on before testing playback.");
                return;
            }
            if (await activateDisplayAudio()) {
                const soundType = testType ? testType.value : "new-game";
                soundQueue.push({ type: soundType });
                runSoundQueue();
            }
        });
    }

    if (activationButton) {
        activationButton.addEventListener("click", async () => {
            if (await activateDisplayAudio()) {
                setDisplaySoundStatus("Sound is enabled for this display.");
                if (!saveSoundPreferences()) return;
                updateSoundControls();
            }
        });
    }
    if (muteButton) {
        muteButton.addEventListener("click", () => {
            displaySoundEnabled = !displaySoundEnabled;
            if (!displaySoundEnabled) stopAllDisplaySounds();
            updateSoundControls();
            saveSoundPreferences();
        });
    }
    if (restoreButton) {
        restoreButton.addEventListener("click", () => {
            displaySoundEnabled = DEFAULT_SOUND_PREFERENCES.enabled;
            displaySoundVolume = DEFAULT_SOUND_PREFERENCES.volume;
            displayEffectVolumes = { ...DEFAULT_SOUND_PREFERENCES.effects };
            updateSoundControls();
            saveSoundPreferences();
        });
    }
    window.addEventListener("storage", event => {
        if (event.key !== SOUND_PREFERENCES_KEY) return;
        const saved = readSoundPreferences(event.newValue);
        if (!saved) return;
        displaySoundEnabled = saved.enabled;
        displaySoundVolume = saved.volume;
        displayEffectVolumes = saved.effects;
        displayAudioWasActivated = saved.activated;
        if (!displaySoundEnabled) stopAllDisplaySounds();
        updateSoundControls();
    });

    updateSoundControls();
}

function addLucideIcons(root) {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
        window.lucide.createIcons({
            attrs: { class: "lucide-icon" },
            root
        });
    }
}

function createTextElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    element.textContent = text;
    return element;
}

function createPlayerList(names, className) {
    const list = document.createElement("ul");
    list.className = className;

    names.forEach(name => {
        list.appendChild(createTextElement("li", "", name));
    });

    return list;
}

function createStatusBadge(status) {
    const statusClass = status.toLowerCase();
    const badge = document.createElement("span");
    badge.className = "status-badge status-" + statusClass;

    const icon = document.createElement("i");
    icon.dataset.lucide = status === "PLAYING"
        ? "activity"
        : status === "AVAILABLE"
            ? "circle-check"
            : status === "RESERVED"
                ? "calendar-check"
                : "wrench";
    badge.appendChild(icon);
    badge.appendChild(document.createTextNode(status));
    return badge;
}

function createEmptyState(title, message, iconName) {
    const empty = document.createElement("div");
    empty.className = "empty-state";

    const icon = document.createElement("i");
    icon.dataset.lucide = iconName;
    empty.appendChild(icon);
    empty.appendChild(createTextElement("strong", "", title));
    if (message) empty.appendChild(createTextElement("span", "", message));
    return empty;
}

function formatElapsed(startedAt) {
    const startTime = Date.parse(startedAt);
    if (!Number.isFinite(startTime)) return "--:--:--";

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - startTime) / 1000));
    const hours = Math.floor(elapsedSeconds / 3600);
    const minutes = Math.floor((elapsedSeconds % 3600) / 60);
    const seconds = elapsedSeconds % 60;

    return [hours, minutes, seconds]
        .map(value => String(value).padStart(2, "0"))
        .join(":");
}

function appendFinishedGameCards(container, previousCards, activeGameKeys) {
    previousCards.forEach(card => {
        if (activeGameKeys.has(card.dataset.gameKey)) return;

        card.classList.remove("game-card-entering");
        card.classList.add("game-card-finishing");
        card.setAttribute("aria-hidden", "true");
        card.addEventListener("animationend", event => {
            if (event.target === card) card.remove();
        }, { once: true });
        window.setTimeout(() => card.remove(), 450);
        container.appendChild(card);
    });
}

function renderOngoingGames(snapshot) {
    const container = document.getElementById("ongoingGames");
    const activeCourts = snapshot.courts.filter(court => court.status === "PLAYING");
    const activeGameKeys = new Set(activeCourts.map(court =>
        JSON.stringify([court.number, court.startedAt])
    ));
    document.getElementById("activeGameCount").textContent = activeCourts.length + " ACTIVE";
    const renderSignature = JSON.stringify(activeCourts.map(court => [
        court.number,
        court.players,
        court.startedAt
    ]));
    if (container.dataset.renderSignature === renderSignature) return;

    const previousCards = Array.from(
        container.querySelectorAll(".game-card[data-game-key]:not(.game-card-finishing)")
    );
    const previousGameKeys = new Set(previousCards.map(card => card.dataset.gameKey));
    container.dataset.renderSignature = renderSignature;
    container.replaceChildren();

    if (activeCourts.length === 0) {
        container.appendChild(createEmptyState(
            "NO ONGOING GAMES",
            "Waiting for the next game to start.",
            "clock-3"
        ));
        appendFinishedGameCards(container, previousCards, activeGameKeys);
        return;
    }

    activeCourts.forEach(court => {
        const card = document.createElement("article");
        card.className = "game-card";
        const gameKey = JSON.stringify([court.number, court.startedAt]);
        card.dataset.gameKey = gameKey;
        if (!previousGameKeys.has(gameKey)) {
            card.classList.add("game-card-entering");
        }

        const top = document.createElement("div");
        top.className = "game-card-top";
        top.appendChild(createTextElement("h3", "court-label", "COURT " + court.number));
        top.appendChild(createStatusBadge("PLAYING"));
        card.appendChild(top);

        if (court.players.length > 0) {
            card.appendChild(createPlayerList(court.players, "player-names"));
        } else {
            card.appendChild(createTextElement("p", "no-player-names", "Player names unavailable"));
        }

        const timer = document.createElement("div");
        timer.className = "game-timer";
        timer.appendChild(createTextElement("span", "", "GAME TIMER"));
        const timerValue = createTextElement("strong", "", formatElapsed(court.startedAt));
        timerValue.dataset.timerStart = court.startedAt || "";
        timer.appendChild(timerValue);
        card.appendChild(timer);
        container.appendChild(card);
    });

    addLucideIcons(container);
    appendFinishedGameCards(container, previousCards, activeGameKeys);
}

function renderRankings(snapshot) {
    const container = document.getElementById("displayRankings");
    const rankings = snapshot.rankings;
    const renderSignature = JSON.stringify(rankings);
    if (container.dataset.renderSignature === renderSignature) return;

    container.dataset.renderSignature = renderSignature;
    container.replaceChildren();

    if (rankings.length === 0) {
        container.appendChild(createEmptyState(
            "NO PLAYER RANKINGS YET",
            "Completed games will appear here.",
            "trophy"
        ));
        return;
    }

    const podiumIcons = ["crown", "medal", "award"];
    rankings.forEach((player, index) => {
        const card = document.createElement("article");
        card.className = "top-player-card podium-" + (index + 1);

        const iconWrap = document.createElement("span");
        iconWrap.className = "podium-icon";
        const icon = document.createElement("i");
        icon.dataset.lucide = podiumIcons[index];
        iconWrap.appendChild(icon);

        const place = createTextElement("span", "podium-place", getOrdinalPlace(player.rank));
        const name = createTextElement("strong", "podium-player-name", player.name);
        const games = createTextElement(
            "span",
            "podium-games",
            player.games + (player.games === 1 ? " completed game" : " completed games")
        );

        card.append(iconWrap, place, name, games);
        container.appendChild(card);
    });

    addLucideIcons(container);
}

function getOrdinalPlace(rank) {
    if (rank === 1) return "1ST PLACE";
    if (rank === 2) return "2ND PLACE";
    if (rank === 3) return "3RD PLACE";
    return rank + "TH PLACE";
}

function renderNextGroup(snapshot) {
    const container = document.getElementById("nextPlayers");
    if (!container) return;

    const players = snapshot.nextGroup.players;
    container.replaceChildren();

    if (players.length === 0) {
        container.appendChild(createEmptyState(
            "NO PLAYERS IN QUEUE",
            "The next group will appear here.",
            "users-round"
        ));
    } else {
        players.forEach((name, index) => {
            const player = document.createElement("div");
            player.className = "next-player";
            player.appendChild(createTextElement("span", "next-player-position", String(index + 1)));
            player.appendChild(createTextElement("strong", "next-player-name", name));
            container.appendChild(player);
        });

        if (snapshot.nextGroup.source === "reservation") {
            const label = createTextElement("p", "reserved-note", "NEXT RESERVED GROUP · FIFO ORDER");
            container.appendChild(label);
        }
    }

    const nextCourt = document.getElementById("nextCourtNumber");
    if (nextCourt) {
        nextCourt.textContent = snapshot.nextCourtNumber
            ? "COURT " + snapshot.nextCourtNumber
            : "NO COURT AVAILABLE";
    }
}

function formatReservationTime(createdAt) {
    if (!createdAt) return "TIME NOT RECORDED";
    return new Date(createdAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit"
    });
}

function renderReservationQueue(snapshot) {
    const container = document.getElementById("reservationQueue");
    container.replaceChildren();

    if (snapshot.reservations.length === 0) {
        container.appendChild(createEmptyState(
            "NO ACTIVE RESERVATIONS",
            "All reservation slots are currently available.",
            "calendar-days"
        ));
        return;
    }

    const table = document.createElement("table");
    table.className = "reservation-queue-table";
    const head = document.createElement("thead");
    const headingRow = document.createElement("tr");
    ["QUEUE", "PLAYERS", "STATUS"]
        .forEach(label => headingRow.appendChild(createTextElement("th", "", label)));
    head.appendChild(headingRow);
    table.appendChild(head);

    const body = document.createElement("tbody");
    snapshot.reservations.forEach((reservation, index) => {
        const row = document.createElement("tr");
        row.className = "reservation-queue-row" +
            (index === 0 ? " is-next-reservation" : "");

        const position = document.createElement("td");
        position.dataset.label = "QUEUE";
        position.appendChild(createTextElement("span", "reservation-position", String(index + 1).padStart(2, "0")));
        row.appendChild(position);

        const players = document.createElement("td");
        players.dataset.label = "PLAYERS";
        players.appendChild(createPlayerList(reservation.players, "reservation-player-names"));
        row.appendChild(players);

        const status = document.createElement("td");
        status.dataset.label = "STATUS";
        const statusBadge = createTextElement(
            "span",
            "reservation-status-badge " + (index === 0 ? "is-next" : "is-waiting"),
            index === 0 ? "NEXT" : "WAITING"
        );
        status.appendChild(statusBadge);
        row.appendChild(status);

        body.appendChild(row);
    });

    table.appendChild(body);
    container.appendChild(table);
}

function setConnectionState(message, connected) {
    const state = document.getElementById("connectionState");
    state.classList.toggle("is-live", connected);
    state.replaceChildren();
    const dot = document.createElement("span");
    dot.className = "connection-dot";
    state.appendChild(dot);
    state.appendChild(document.createTextNode(" " + message));
}

function renderSnapshot(snapshot, source) {
    const normalized = normalizeSnapshot(snapshot);
    if (!normalized) {
        setConnectionState("INVALID DISPLAY DATA", false);
        return;
    }

    const soundEvents = latestSnapshot && source !== "stored"
        ? normalized.soundEvents.concat(detectSnapshotSoundEvents(latestSnapshot, normalized))
        : [];
    latestSnapshot = normalized;
    renderOngoingGames(normalized);
    renderRankings(normalized);
    renderNextGroup(normalized);
    renderReservationQueue(normalized);
    document.getElementById("lastUpdated").textContent =
        new Date(normalized.updatedAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit"
        });

    if (source === "opener" || source === "channel") {
        setConnectionState("LIVE · SAME-BROWSER CONNECTION", true);
    } else if (source === "storage") {
        setConnectionState("LIVE · SAME-BROWSER UPDATE", true);
    } else {
        setConnectionState("SAVED SNAPSHOT · WAITING FOR UPDATES", false);
    }

    addLucideIcons(document);
    playSnapshotSoundEvents(soundEvents);
}

function readStoredSnapshot() {
    try {
        const serialized = localStorage.getItem(DISPLAY_STORAGE_KEY);
        if (!serialized) return;
        renderSnapshot(JSON.parse(serialized), "stored");
    } catch (error) {
        console.error("Unable to read the public display snapshot:", error);
        setConnectionState("UNABLE TO READ DISPLAY DATA", false);
    }
}

function initializeDisplaySync() {
    window.addEventListener("storage", event => {
        if (event.key !== DISPLAY_STORAGE_KEY || !event.newValue) return;
        try {
            renderSnapshot(JSON.parse(event.newValue), "storage");
        } catch (error) {
            console.error("Unable to process a public display update:", error);
            setConnectionState("UNABLE TO READ DISPLAY UPDATE", false);
        }
    });

    if (typeof window.BroadcastChannel === "function") {
        displayChannel = new window.BroadcastChannel(DISPLAY_CHANNEL_NAME);
        displayChannel.onmessage = event => {
            if (event.data && event.data.type === "snapshot") {
                renderSnapshot(event.data.snapshot, "channel");
            }
        };
        displayChannel.postMessage({ type: "connect" });
    }

    window.addEventListener("message", event => {
        const isLocalFile = window.location.protocol === "file:" &&
            event.origin === "null";
        const sameOrigin = event.origin === window.location.origin;
        if (
            !window.opener ||
            event.source !== window.opener ||
            (!sameOrigin && !isLocalFile) ||
            !event.data ||
            event.data.type !== "new-guide-display-snapshot"
        ) {
            return;
        }

        renderSnapshot(event.data.snapshot, "opener");
    });

    if (window.opener) {
        window.opener.postMessage(
            { type: "new-guide-display-connect" },
            window.location.protocol === "file:" ? "*" : window.location.origin
        );
    }

    readStoredSnapshot();
}

function updateClock() {
    const now = new Date();
    document.getElementById("displayDate").textContent = now.toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric"
    });
    document.getElementById("displayTime").textContent = now.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit"
    });

    if (latestSnapshot) {
        document.querySelectorAll("[data-timer-start]").forEach(timer => {
            timer.textContent = formatElapsed(timer.dataset.timerStart);
        });
    }
}

function toggleFullscreen() {
    if (document.fullscreenElement) {
        document.exitFullscreen().catch(error => {
            console.error("Unable to exit full screen:", error);
        });
        return;
    }

    if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(error => {
            console.error("Unable to enter full screen:", error);
        });
    }
}

function updateFullscreenButton() {
    const button = document.getElementById("fullscreenButton");
    const label = button.querySelector("span");
    const icon = button.querySelector("[data-lucide]");
    const isFullscreen = Boolean(document.fullscreenElement);

    label.textContent = isFullscreen ? "EXIT FULL SCREEN" : "FULL SCREEN";
    button.setAttribute("aria-label", isFullscreen ? "Exit full screen" : "Enter full screen");
    icon.setAttribute("data-lucide", isFullscreen ? "minimize" : "maximize");
    addLucideIcons(button);
}

document.getElementById("fullscreenButton").addEventListener("click", toggleFullscreen);
document.addEventListener("fullscreenchange", updateFullscreenButton);
document.addEventListener("keydown", event => {
    if (event.key === "Escape" && document.fullscreenElement) {
        document.exitFullscreen().catch(error => {
            console.error("Unable to exit full screen:", error);
        });
    }
});
initializeDisplaySound();
updateClock();
window.setInterval(updateClock, 1000);
initializeDisplaySync();
addLucideIcons(document);
