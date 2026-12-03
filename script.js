

/* =================================================
   DATA
================================================= */

let players = [];

let selectedPlayers = [];

let replacementOldPlayer = null;

let replacementNewPlayer = null;

let replacementMode = false;

// Stores the reservation group selected from the Reservation page.
// Reserved players are selected as a group, not one-by-one.
let selectedReservationIndex = null;

let totalGames = 0;

let paymentRate = 30;

const playerFee = 100;

let reservations = [];

let gameHistory = [];
let pendingHistoryDeleteId = null;

const PUBLIC_DISPLAY_KEY = "newGuideBadmintonAcademyPublicDisplay";
const PUBLIC_DISPLAY_CHANNEL = "newGuideBadmintonAcademyDisplaySync";

let publicDisplayChannel = null;
let publicDisplayWindows = [];
let pendingPublicDisplaySoundEvents = [];

function createReservationId() {
    return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

function createGameHistoryId(existingIds) {
    let id;
    do {
        id = Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    } while (existingIds && existingIds.has(id));
    return id;
}

// Start with one court. Add more courts using the Add Court button.
let courts = [
    {
        current: [],
        currentStarted: false,
        startedAt: null,
        maintenance: false
    }
];


/* =================================================
   LOCAL STORAGE
================================================= */

const STORAGE_KEY =
    "newGuideBadmintonAcademyData";


function saveData() {

    const data = {

        players: players,

        totalGames: totalGames,

        paymentRate: paymentRate,

        reservations: reservations,

        gameHistory: gameHistory,

        courts: courts

    };


    localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(data)
    );

    publishPublicDisplay();

    updateStorageStatus();

}


function loadData() {

    const saved =
        localStorage.getItem(STORAGE_KEY);


    if (!saved) {

        return;

    }


    try {

        const data =
            JSON.parse(saved);


        players =
            data.players || [];


        totalGames =
            data.totalGames || 0;

        paymentRate =
            Number.isFinite(Number(data.paymentRate))
                ? Math.max(0, Number(data.paymentRate))
                : 30;


        reservations =
            Array.isArray(data.reservations) ? data.reservations : [];
        const reservationIds = new Set();
        let reservationMetadataMigrationRequired = false;
        reservations = reservations.map(reservation => {
            if (!reservation || typeof reservation !== "object") return reservation;
            let id = typeof reservation.id === "string" && reservation.id.length > 0
                ? reservation.id
                : null;
            if (!id || reservationIds.has(id)) {
                id = createReservationId();
                reservationMetadataMigrationRequired = true;
            }
            reservationIds.add(id);
            return { ...reservation, id };
        });


        gameHistory =
            Array.isArray(data.gameHistory) ? data.gameHistory : [];
        const gameHistoryIds = new Set();
        let gameHistoryMetadataMigrationRequired = false;
        gameHistory = gameHistory.map(game => {
            if (!game || typeof game !== "object") return game;
            let id = typeof game.id === "string" && game.id.length > 0
                ? game.id
                : null;
            if (!id || gameHistoryIds.has(id)) {
                id = createGameHistoryId(gameHistoryIds);
                gameHistoryMetadataMigrationRequired = true;
            }
            gameHistoryIds.add(id);
            return { ...game, id };
        });


        courts = data.courts || [
            {
                current: [],
                currentStarted: false
            }
        ];


        // Ensure every saved court has the expected data structure.
        if (!Array.isArray(courts)) courts = [];
        const courtTimerMigrationRequired = courts.some(court =>
            court.currentStarted &&
            (typeof court.startedAt !== "string" || !Number.isFinite(Date.parse(court.startedAt)))
        );
        courts = courts.map(court => {
            const currentStarted = Boolean(court.currentStarted);
            const savedStart = typeof court.startedAt === "string" && Number.isFinite(Date.parse(court.startedAt))
                ? court.startedAt
                : null;

            return {
                current: Array.isArray(court.current) ? court.current : [],
                currentStarted,
                startedAt: currentStarted ? (savedStart || new Date().toISOString()) : null,
                maintenance: Boolean(court.maintenance)
            };
        });
        if (courts.length === 0) {
            courts = [{ current: [], currentStarted: false, startedAt: null, maintenance: false }];
        }

        // Migrate the old default setup (four empty courts) to one starting court.
        // Keep any saved courts if they contain active games.
        if (courts.length === 4 && courts.every(court => court.current.length === 0 && !court.currentStarted)) {
            courts = [courts[0]];
        }

        selectedPlayers = [];

        replacementOldPlayer = null;

        replacementNewPlayer = null;

        replacementMode = false;

        if (
            courtTimerMigrationRequired ||
            reservationMetadataMigrationRequired ||
            gameHistoryMetadataMigrationRequired
        ) {
            saveData();
        }

    }

    catch (error) {

        console.error(
            "Unable to load saved data:",
            error
        );

    }

}


function updateStorageStatus() {

    const status =
        document.getElementById(
            "storageStatus"
        );


    if (status) {

        status.innerHTML =
            iconTag("check") + " Data saved automatically in this browser.";

        renderLucideIcons();

    }

}


function toggleSidebar() {
    const sidebar = document.getElementById("sidebar");
    if (sidebar) sidebar.classList.toggle("open");
}

function iconTag(name) {
    return '<span class="icon-wrap"><i data-lucide="' + name + '"></i></span>';
}

function renderLucideIcons() {
    if (window.lucide && typeof window.lucide.createIcons === "function") {
        window.lucide.createIcons({ attrs: { class: "lucide-icon" } });
    }
}

function formatElapsedDuration(milliseconds) {
    const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    return [hours, minutes, seconds]
        .map(value => String(value).padStart(2, "0"))
        .join(":");
}

function startCourtTimer(court) {
    court.startedAt = new Date().toISOString();
}

function animateCounter(element, endValue, formatter) {
    if (!element || !Number.isFinite(Number(endValue))) return;

    const prefersReducedMotion = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
        element.textContent = formatter ? formatter(Number(endValue), Number(endValue)) : Number(endValue);
        return;
    }

    const startValue = Number(String(element.textContent || "0").replace(/[^0-9.-]/g, "")) || 0;
    const targetValue = Number(endValue);
    const duration = 420;
    const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
    const raf = typeof window !== "undefined" && window.requestAnimationFrame
        ? window.requestAnimationFrame.bind(window)
        : (cb) => setTimeout(() => cb(Date.now()), 16);

    const tick = (time) => {
        const progress = Math.min((time - startTime) / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        const currentValue = startValue + (targetValue - startValue) * eased;

        element.textContent = formatter
            ? formatter(Math.round(currentValue), targetValue)
            : Math.round(currentValue);

        if (progress < 1) {
            raf(tick);
        }
    };

    raf(tick);
}

/* =================================================
   NAVIGATION
================================================= */

function showPage(page) {
    const sidebar = document.getElementById("sidebar");
    if (sidebar && window.innerWidth <= 800) {
        sidebar.classList.remove("open");
    }


    document
        .getElementById("queuePage")
        .classList.remove("active");

    document
        .getElementById("reservationPage")
        .classList.remove("active");

    document
        .getElementById("dashboardPage")
        .classList.remove("active");

    document
        .getElementById("paymentPage")
        .classList.remove("active");

    document
        .getElementById("historyPage")
        .classList.remove("active");

    document
        .getElementById("liveDisplayPage")
        .classList.remove("active");


    document
        .getElementById("queueNav")
        .classList.remove("active");

    document
        .getElementById("reservationNav")
        .classList.remove("active");

    document
        .getElementById("dashboardNav")
        .classList.remove("active");

    document
        .getElementById("paymentNav")
        .classList.remove("active");

    document
        .getElementById("historyNav")
        .classList.remove("active");

    document
        .getElementById("liveDisplayNav")
        .classList.remove("active");


    if (page === "queue") {

        document
            .getElementById("queuePage")
            .classList.add("active");

        document
            .getElementById("queueNav")
            .classList.add("active");

    }

    else if (page === "reservation") {

        document
            .getElementById("reservationPage")
            .classList.add("active");

        document
            .getElementById("reservationNav")
            .classList.add("active");

        renderReservations();

    }

    else if (page === "dashboard") {

        document
            .getElementById("dashboardPage")
            .classList.add("active");

        document
            .getElementById("dashboardNav")
            .classList.add("active");

        renderDashboard();

    }

    else if (page === "payment") {

        document
            .getElementById("paymentPage")
            .classList.add("active");

        document
            .getElementById("paymentNav")
            .classList.add("active");

        renderPayments();

    }

    else if (page === "history") {

        document
            .getElementById("historyPage")
            .classList.add("active");

        document
            .getElementById("historyNav")
            .classList.add("active");

        renderHistory();

    }

    else if (page === "liveDisplay") {

        document
            .getElementById("liveDisplayPage")
            .classList.add("active");

        document
            .getElementById("liveDisplayNav")
            .classList.add("active");

        updatePublicDisplayAccess();

    }


}

function getPublicDisplaySnapshot() {
    const reservationGroup = reservations.length > 0 &&
        Array.isArray(reservations[0].players)
        ? reservations[0].players.filter(name => typeof name === "string").slice(0, 4)
        : [];
    const selectedGroup = selectedPlayers.length === 4
        ? selectedPlayers.filter(name => typeof name === "string").slice(0, 4)
        : [];
    const waitingGroup = players
        .filter(player =>
            player &&
            typeof player.name === "string" &&
            !player.paid &&
            getPlayerStatus(player.name) === "waiting"
        )
        .slice(0, 4)
        .map(player => player.name);

    const nextGroup = reservationGroup.length > 0
        ? reservationGroup
        : selectedGroup.length === 4
            ? selectedGroup
            : waitingGroup;
    const nextGroupSource = reservationGroup.length > 0
        ? "reservation"
        : selectedGroup.length === 4
            ? "selected"
            : waitingGroup.length > 0
                ? "queue"
                : "none";
    const nextCourtIndex = courts.findIndex(court =>
        !court.maintenance &&
        court.current.length === 0 &&
        !court.currentStarted
    );
    const seenReservationIds = new Set();
    const activeReservations = reservations
        .filter(reservation =>
            reservation &&
            Array.isArray(reservation.players) &&
            reservation.players.length > 0 &&
            !["CANCELLED", "COMPLETED"].includes(
                String(reservation.status || "").toUpperCase()
            )
        )
        .filter(reservation => {
            const id = typeof reservation.id === "string" && reservation.id.length > 0
                ? reservation.id
                : null;
            if (!id || seenReservationIds.has(id)) return false;
            seenReservationIds.add(id);
            return true;
        });

    return {
        version: 1,
        updatedAt: new Date().toISOString(),
        courts: courts.map((court, index) => {
            let status = "AVAILABLE";
            if (court.maintenance) {
                status = "MAINTENANCE";
            } else if (court.currentStarted) {
                status = "PLAYING";
            } else if (
                court.current.length > 0 ||
                (reservationGroup.length > 0 && nextCourtIndex === index)
            ) {
                status = "RESERVED";
            }

            return {
                number: index + 1,
                status,
                players: court.current
                    .filter(name => typeof name === "string")
                    .slice(0, 4),
                startedAt: court.currentStarted && court.startedAt
                    ? court.startedAt
                    : null,
                reservedPlayers: reservationGroup.length > 0 && nextCourtIndex === index
                    ? reservationGroup
                    : []
            };
        }),
        nextGroup: {
            players: nextGroup,
            source: nextGroupSource,
            position: 1
        },
        rankings: getRankedPlayers().slice(0, 3).map(player => ({
            name: player.name,
            games: player.games,
            rank: player.rank
        })),
        reservations: activeReservations.map((reservation, index) => ({
            id: reservation.id,
            players: reservation.players
                .filter(name => typeof name === "string")
                .filter((name, playerIndex, names) =>
                    names.findIndex(candidate =>
                        candidate.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase()
                    ) === playerIndex
                )
                .slice(0, 4),
            createdAt: typeof reservation.createdAt === "string" &&
                Number.isFinite(Date.parse(reservation.createdAt))
                ? reservation.createdAt
                : null,
            status: index === 0 ? "NEXT" : "WAITING",
            courtNumber: index === 0 && nextCourtIndex >= 0
                ? nextCourtIndex + 1
                : null
        })),
        soundEvents: pendingPublicDisplaySoundEvents.slice(),
        nextCourtNumber: nextCourtIndex >= 0 ? nextCourtIndex + 1 : null
    };
}

function queuePublicDisplaySound(type, courtIndex) {
    pendingPublicDisplaySoundEvents.push({
        id: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2),
        type,
        courtNumber: Number.isInteger(courtIndex) ? courtIndex + 1 : null
    });
}

function publishPublicDisplay() {
    const snapshot = getPublicDisplaySnapshot();
    const serialized = JSON.stringify(snapshot);

    localStorage.setItem(PUBLIC_DISPLAY_KEY, serialized);

    if (publicDisplayChannel) {
        publicDisplayChannel.postMessage({
            type: "snapshot",
            snapshot
        });
    }

    publicDisplayWindows = publicDisplayWindows.filter(displayWindow => {
        if (displayWindow.closed) return false;
        displayWindow.postMessage({
            type: "new-guide-display-snapshot",
            snapshot
        }, window.location.protocol === "file:" ? "*" : window.location.origin);
        return true;
    });

    pendingPublicDisplaySoundEvents = [];
}

function initializePublicDisplaySync() {
    if (typeof window.BroadcastChannel === "function") {
        publicDisplayChannel = new window.BroadcastChannel(PUBLIC_DISPLAY_CHANNEL);
        publicDisplayChannel.onmessage = event => {
            if (event.data && event.data.type === "connect") {
                publicDisplayChannel.postMessage({
                    type: "snapshot",
                    snapshot: getPublicDisplaySnapshot()
                });
            }
        };
    }

    window.addEventListener("message", event => {
        if (
            !event.data ||
            event.data.type !== "new-guide-display-connect" ||
            !publicDisplayWindows.includes(event.source)
        ) {
            return;
        }

        const sameOrigin = event.origin === window.location.origin;
        const localFileWindow = window.location.protocol === "file:" && event.origin === "null";
        if (!sameOrigin && !localFileWindow) return;

        event.source.postMessage({
            type: "new-guide-display-snapshot",
            snapshot: getPublicDisplaySnapshot()
        }, localFileWindow ? "*" : window.location.origin);
    });
}

function getPublicDisplayURL() {
    return new URL("display.html", window.location.href).href;
}

function updatePublicDisplayAccess() {
    const linkInput = document.getElementById("publicDisplayLink");
    const notice = document.getElementById("displayLinkNotice");
    if (linkInput) linkInput.value = getPublicDisplayURL();

    if (notice) {
        notice.textContent = window.location.protocol === "file:"
            ? "This file link works only on this computer. Other screens need the site hosted on a reachable web server and a shared backend; LocalStorage is browser-local."
            : "This link can open on another screen, but LocalStorage and browser messaging only sync this browser. Cross-device live updates require a shared backend such as Firebase.";
    }
}

function setPublicDisplayLinkStatus(message) {
    const status = document.getElementById("displayLinkStatus");
    if (status) status.textContent = message;
}

function openPublicDisplay() {
    publishPublicDisplay();
    const displayWindow = window.open(getPublicDisplayURL(), "_blank");
    if (!displayWindow) {
        setPublicDisplayLinkStatus("The browser blocked the new window. Allow pop-ups or copy the display link.");
        return;
    }

    publicDisplayWindows.push(displayWindow);
    setPublicDisplayLinkStatus("Public display opened. Same-browser updates are enabled while this management page remains open.");
}

function copyPublicDisplayLink() {
    const linkInput = document.getElementById("publicDisplayLink");
    if (!linkInput) return;

    const url = getPublicDisplayURL();
    linkInput.value = url;

    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(url).then(
            () => setPublicDisplayLinkStatus("Display link copied."),
            error => {
                console.error("Unable to copy the public display link:", error);
                copyPublicDisplayLinkFallback(linkInput);
            }
        );
        return;
    }

    copyPublicDisplayLinkFallback(linkInput);
}

function copyPublicDisplayLinkFallback(linkInput) {
    linkInput.focus();
    linkInput.select();
    const copied = document.execCommand("copy");
    setPublicDisplayLinkStatus(
        copied
            ? "Display link copied."
            : "Select the URL above and copy it manually."
    );
}


/* =================================================
   ADD PLAYER
================================================= */

function addPlayer() {

    const input =
        document.getElementById("playerInput");

    const name =
        input.value.trim();


    if (name === "") {

        alert(
            "Please enter a player name."
        );

        return;

    }


    const exists =
        players.some(
            player =>
            player.name.toLowerCase()
            === name.toLowerCase()
        );


    if (exists) {

        alert(
            "Player already exists."
        );

        return;

    }


    players.push({

        name: name,

        games: 0,

        paid: false

    });


    input.value = "";

    saveData();

    renderAll();

}


/* =================================================
   ENTER KEY
================================================= */

document
    .getElementById("playerInput")
    .addEventListener(
        "keypress",
        function(event) {

            if (event.key === "Enter") {

                addPlayer();

            }

        }
    );


/* =================================================
   PLAYER STATUS
================================================= */

function getPlayerStatus(name) {

    for (
        let i = 0;
        i < courts.length;
        i++
    ) {

        if (
            courts[i].current.includes(name)
        ) {

            if (courts[i].currentStarted) {

                return "playing";

            }

            else {

                return "ready";

            }

        }

    }


    for (
        let i = 0;
        i < reservations.length;
        i++
    ) {

        if (
            reservations[i].players.includes(name)
        ) {

            return "reserved";

        }

    }


    return "waiting";

}


/* =================================================
   GET PLAYER COURT
================================================= */

function getPlayerCourt(name) {

    for (
        let i = 0;
        i < courts.length;
        i++
    ) {

        if (
            courts[i].current.includes(name)
        ) {

            return i + 1;

        }

    }

    return null;

}


/* =================================================
   SELECT PLAYER / REPLACEMENT
================================================= */

function togglePlayer(name) {

    const player =
        players.find(
            p => p.name === name
        );


    if (player && player.paid) {

        alert(
            player.name +
            " is already PAID and cannot be selected to play."
        );

        return;

    }


    const status =
        getPlayerStatus(name);


    /*
       NORMAL MODE:
       - Waiting players can be selected for a new game.
       - Reserved players can also be selected from the main player list.
         They are still available for manual selection.
       - Playing players can still be selected for a reservation.
       - Ready players cannot be selected.
    */
    if (!replacementMode) {

        if (status === "ready") {

            return;

        }

        /*
           RESERVED PLAYERS CAN ALSO BE SELECTED FROM THE MAIN
           PLAYER LIST. Their reservation remains until the selected
           group is started.
        */


        const index =
            selectedPlayers.indexOf(name);


        if (index !== -1) {

            selectedPlayers.splice(
                index,
                1
            );

        }

        else {

            if (
                selectedPlayers.length >= 4
            ) {

                alert(
                    "You can only select 4 players."
                );

                return;

            }

            selectedPlayers.push(name);

        }


        renderAll();

        return;

    }


    /*
       REPLACEMENT MODE:
       Select a playing player first, then a waiting player.
    */
    if (replacementOldPlayer) {

        if (status === "waiting") {

            const waitingPlayer =
                players.find(
                    p => p.name === name
                );


            if (waitingPlayer && waitingPlayer.paid) {

                alert(
                    waitingPlayer.name +
                    " is already PAID and cannot be used as a replacement."
                );

                return;

            }


            replacementNewPlayer =
                replacementNewPlayer === name
                ? null
                : name;


            selectedPlayers =
                selectedPlayers.filter(
                    playerName =>
                    playerName !== name
                );


            renderAll();

            return;

        }


        if (status === "playing") {

            replacementOldPlayer =
                replacementOldPlayer === name
                ? null
                : name;

            replacementNewPlayer = null;

            renderAll();

            return;

        }


        alert(
            "Please select the waiting player who will replace them."
        );

        return;

    }


    if (status === "playing") {

        replacementOldPlayer = name;

        replacementNewPlayer = null;

        renderAll();

        return;

    }


    if (status === "ready") {

        return;

    }


    alert(
        "Replacement Mode is ON. Select a playing player first."
    );

}


/* =================================================
   TOGGLE REPLACEMENT MODE
================================================= */

function toggleReplacementMode() {

    replacementMode = !replacementMode;

    replacementOldPlayer = null;
    replacementNewPlayer = null;
    selectedPlayers = [];

    renderAll();

}


/* =================================================
   REPLACE PLAYER
================================================= */

function replaceSelectedPlayer() {

    if (!replacementOldPlayer) {

        alert(
            "In Select Players, first choose the player to replace."
        );

        return;

    }


    if (!replacementNewPlayer) {

        alert(
            "Please select the waiting player who will replace them first."
        );

        return;

    }


    let courtIndex = -1;

    let playerIndex = -1;


    for (
        let i = 0;
        i < courts.length;
        i++
    ) {

        const index =
            courts[i].current.indexOf(
                replacementOldPlayer
            );


        if (
            index !== -1
            &&
            courts[i].currentStarted
        ) {

            courtIndex = i;

            playerIndex = index;

            break;

        }

    }


    if (courtIndex === -1) {

        alert(
            "The selected player is no longer playing."
        );

        clearReplacementSelection();

        return;

    }


    const oldPlayer =
        replacementOldPlayer;

    const newPlayer =
        replacementNewPlayer;


    const court =
        courts[courtIndex];


    const oldPlayerData =
        players.find(
            player =>
            player.name === oldPlayer
        );


    const newPlayerData =
        players.find(
            player =>
            player.name === newPlayer
        );


    if (
        !newPlayerData
        ||
        getPlayerStatus(newPlayer) !== "waiting"
    ) {

        alert(
            "The replacement player must be waiting."
        );

        return;

    }


    if (
        oldPlayerData
        &&
        oldPlayerData.games > 0
    ) {

        oldPlayerData.games--;

        if (
            oldPlayerData.games === 0
        ) {

            oldPlayerData.paid = false;
            delete oldPlayerData.paidAmount;

        }

    }


    newPlayerData.games++;

    newPlayerData.paid = false;
    delete newPlayerData.paidAmount;


    court.current[playerIndex] =
        newPlayer;


    selectedPlayers =
        selectedPlayers.filter(
            name =>
            name !== newPlayer
        );


    replacementOldPlayer = null;

    replacementNewPlayer = null;

    queuePublicDisplaySound("player-replaced", courtIndex);

    saveData();

    renderAll();


    alert(
        oldPlayer +
        " was replaced by " +
        newPlayer +
        ".\n\n" +
        "Dashboard and payment records have been updated."
    );

}


/* =================================================
   REPLACEMENT UI
================================================= */

function updateReplacementUI() {

    const statusElement =
        document.getElementById(
            "replacementStatus"
        );


    const button =
        document.getElementById(
            "replacePlayerButton"
        );


    const modeButton =
        document.getElementById(
            "replacementModeButton"
        );


    if (!statusElement || !button) {

        return;

    }


    if (modeButton) {

        modeButton.innerHTML =
            replacementMode
            ? iconTag("rotate-ccw") + " Replacement Mode: ON"
            : iconTag("rotate-ccw") + " Replacement Mode: OFF";

        renderLucideIcons();

    }


    if (!replacementMode) {

        statusElement.textContent =
            "Reservation mode is active. You can select waiting players AND players who are currently playing, then click Make Reservation.";

        button.disabled = true;

        return;

    }


    if (
        replacementOldPlayer
        &&
        replacementNewPlayer
    ) {

        statusElement.textContent =
            "Replace " +
            replacementOldPlayer +
            " → " +
            replacementNewPlayer +
            ". Ready to replace.";

        button.disabled = false;

    }

    else if (replacementOldPlayer) {

        statusElement.textContent =
            "Selected player to replace: " +
            replacementOldPlayer +
            ". Now select the waiting player who will replace them.";

        button.disabled = true;

    }

    else {

        statusElement.textContent =
            "Replacement Mode is ON. Select a playing player first, then select the waiting replacement player.";

        button.disabled = true;

    }

}


/* =================================================
   REMOVE PLAYER
================================================= */

function removeSelectedPlayer() {

    if (
        selectedPlayers.length !== 1
    ) {

        alert(
            "Please select exactly one player to remove."
        );

        return;

    }


    const playerName =
        selectedPlayers[0];


    const status =
        getPlayerStatus(playerName);


    if (
        status !== "waiting"
    ) {

        alert(
            "Only waiting players can be removed. Playing, ready, or reserved players cannot be removed."
        );

        return;

    }


    const confirmation =
        confirm(
            "Are you sure you want to remove " +
            playerName +
            " from the player list?"
        );


    if (!confirmation) {

        return;

    }


    players =
        players.filter(
            player =>
            player.name !== playerName
        );


    selectedPlayers = [];


    if (
        replacementOldPlayer === playerName
    ) {

        replacementOldPlayer = null;

    }


    if (
        replacementNewPlayer === playerName
    ) {

        replacementNewPlayer = null;

    }


    saveData();

    renderAll();

}


/* =================================================
   CLEAR SELECTION
================================================= */

function clearSelection() {

    selectedPlayers = [];
    selectedReservationIndex = null;

    renderAll();

}


/* =================================================
   START GAME
================================================= */

function startGame(courtIndex) {

    const court =
        courts[courtIndex];

    if (!court) return;

    if (court.maintenance) {
        alert("This court is marked for maintenance and cannot start a game.");
        return;
    }


    if (
        court.current.length === 4
        &&
        court.currentStarted === false
    ) {

        court.currentStarted = true;
        startCourtTimer(court);
        queuePublicDisplaySound("court-assignment", courtIndex);
        queuePublicDisplaySound("new-game", courtIndex);

        addGame(court.current);

        totalGames++;

        saveData();

        alert(
            "Game started!"
        );


        renderAll();

        return;

    }


    if (
        court.current.length > 0
        &&
        court.currentStarted === true
    ) {

        alert(
            "This court is currently occupied."
        );

        return;

    }


    if (
        selectedPlayers.length !== 4
    ) {

        alert(
            "Please select exactly 4 players."
        );

        return;

    }

    if (court.current.length > 0) {
        alert("This court already has players assigned.");
        return;
    }


    const invalidPlayers =
        selectedPlayers.filter(
            name => {
                const status = getPlayerStatus(name);
                return status !== "waiting" && status !== "reserved";
            }
        );


    if (invalidPlayers.length > 0) {

        alert(
            "Only waiting or reserved players can be started in a new game.\n\n" +
            "Please select 4 available players."
        );

        return;

    }


    const gamePlayers =
        [...selectedPlayers];


    /*
       Remove selected players from their reservation queue(s).
       Reservation players are NOT moved automatically; they only
       leave the queue when the operator manually selects them and
       starts their game. Any unselected reserved players remain queued.
    */
    reservations = reservations
        .map(reservation => ({
            ...reservation,
            players: reservation.players.filter(
                name => !gamePlayers.includes(name)
            )
        }))
        .filter(reservation => reservation.players.length > 0);

    selectedReservationIndex = null;


    court.current =
        gamePlayers;

    court.currentStarted =
        true;
    startCourtTimer(court);
    queuePublicDisplaySound("court-assignment", courtIndex);
    queuePublicDisplaySound("new-game", courtIndex);


    addGame(gamePlayers);

    totalGames++;
    selectedPlayers = [];


    saveData();

    renderAll();

}


/* =================================================
   MAKE RESERVATION
================================================= */

function makeReservation() {

    if (
        selectedPlayers.length !== 4
    ) {

        alert(
            "Please select exactly 4 players before making a reservation."
        );

        return;

    }


    const activeGame =
        courts.some(
            court =>
            court.current.length === 4
            &&
            court.currentStarted === true
        );


    if (!activeGame) {

        alert(
            "A reservation can only be made while a game is currently playing."
        );

        return;

    }


    /*
       Players are allowed to have more than one future reservation.
       This is useful when a player is already reserved for a later
       game but wants to queue another game after that.
    */


    const unavailablePlayer =
        selectedPlayers.some(
            name => {

                const status =
                    getPlayerStatus(name);

                /*
                   Playing players are intentionally allowed here.
                   They are reserving their NEXT game while their
                   current game is still in progress.
                */
                return status === "ready";

            }
        );


    if (unavailablePlayer) {

        alert(
            "One or more selected players are already ready for a court. Playing players may still reserve their next game."
        );

        return;

    }


    reservations.push({
        id: createReservationId(),
        createdAt: new Date().toISOString(),
        players: [...selectedPlayers]
    });

    queuePublicDisplaySound("reservation-added");


    const queueNumber =
        reservations.length;


    selectedPlayers = [];


    saveData();


    alert(
        "Reservation added successfully!\n\n" +
        "You are Reservation #" +
        queueNumber +
        " in the queue."
    );


    renderAll();

}


/* =================================================
   ADD GAME COUNT
================================================= */

function addGame(playerNames) {

    playerNames.forEach(name => {

        const player =
            players.find(
                p =>
                p.name === name
            );


        if (player) {

            player.games++;

            player.paid = false;
            delete player.paidAmount;

        }

    });

}


/* =================================================
   FINISH GAME
================================================= */

function finishGame(courtIndex) {

    const court =
        courts[courtIndex];


    if (
        court.current.length === 0
        ||
        court.currentStarted === false
    ) {

        return;

    }

    const endTimestamp = new Date().toISOString();

    addToHistory(
        courtIndex,
        court.current,
        court.startedAt,
        endTimestamp
    );
    queuePublicDisplaySound("game-completed", courtIndex);


    /*
       IMPORTANT:
       Do NOT automatically move a reservation into the court.
       The court becomes available and the operator manually chooses
       the 4 players for the next game from the Select Players list.
    */
    court.current = [];
    court.currentStarted = false;
    court.startedAt = null;

    saveData();

    renderAll();

}


/* =================================================
   CANCEL CURRENT GAME
================================================= */

function cancelGame(courtIndex) {

    const court =
        courts[courtIndex];

    if (
        !court
        ||
        court.current.length === 0
        ||
        court.currentStarted === false
    ) {

        return;

    }

    const confirmed =
        confirm(
            "Cancel this game?\n\n" +
            "The 4 players will be removed from the current court.\n" +
            "This canceled game will NOT be added to Game History, Dashboard game totals, or Payments."
        );

    if (!confirmed) {
        return;
    }

    /*
       A game is counted as soon as it starts, and each player receives
       +1 game at that time. Since this game is being canceled, undo
       those changes so the canceled game leaves no record.
    */
    court.current.forEach(name => {

        const player =
            players.find(p => p.name === name);

        if (player && player.games > 0) {
            player.games--;
        }

    });

    if (totalGames > 0) {
        totalGames--;
    }

    /*
       Do NOT call addToHistory().
       Removing the court contents is enough for a canceled game, and
       player game counts / totalGames above are rolled back.
    */
    court.current = [];
    court.currentStarted = false;
    court.startedAt = null;

    selectedPlayers = [];
    selectedReservationIndex = null;
    replacementOldPlayer = null;
    replacementNewPlayer = null;

    saveData();
    renderAll();

    alert(
        "Game canceled successfully.\n\n" +
        "No game history, dashboard game count, or payment record was added."
    );

}


/* =================================================
   GAME HISTORY
================================================= */

function addToHistory(
    courtIndex,
    playerNames,
    startedAt,
    endedAt
) {

    const endDate = endedAt ? new Date(endedAt) : new Date();
    const startDate = startedAt ? new Date(startedAt) : null;
    const durationMs = startDate && Number.isFinite(startDate.getTime())
        ? Math.max(0, endDate.getTime() - startDate.getTime())
        : null;


    gameHistory.unshift({

        id:
            createGameHistoryId(new Set(gameHistory.map(game => game && game.id))),

        gameNumber:
            totalGames,

        court:
            courtIndex + 1,

        players:
            [...playerNames],

        date:
            endDate.toLocaleDateString(),

        time:
            endDate.toLocaleTimeString(),

        startTime:
            startDate && Number.isFinite(startDate.getTime())
                ? startDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
                : null,

        endTime:
            endDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),

        startedAt:
            startDate && Number.isFinite(startDate.getTime()) ? startDate.toISOString() : null,

        endedAt:
            endDate.toISOString(),

        durationMs:
            durationMs,

        duration:
            durationMs === null ? null : formatElapsedDuration(durationMs)

    });

}


function renderHistory() {

    const table =
        document.getElementById(
            "historyTable"
        );


    if (!table) {

        return;

    }


    document
        .getElementById(
            "historyTotalGames"
        )
        .textContent =
        gameHistory.length;


    document
        .getElementById(
            "historyRecentCount"
        )
        .textContent =
        Math.min(
            gameHistory.length,
            5
        );


    document
        .getElementById(
            "historyLatestGame"
        )
        .textContent =
        gameHistory.length > 0
        ? "#" + gameHistory[0].gameNumber
        : "-";


    const courtsUsed =
        new Set(
            gameHistory.map(
                game =>
                game.court
            )
        ).size;


    document
        .getElementById(
            "historyCourtsUsed"
        )
        .textContent =
        courtsUsed;


    table.innerHTML = "";


    if (
        gameHistory.length === 0
    ) {

        table.innerHTML = `

            <tr>

                <td
                    colspan="10"
                    class="history-empty">

                    ${iconTag("trophy")}<br><br>

                    <strong>
                        No completed games yet.
                    </strong>

                    <br><br>

                    Finish a game to see it here.

                </td>

            </tr>

        `;

        renderLucideIcons();

        return;

    }


    gameHistory.forEach(
        (game, index) => {

            const row =
                document.createElement(
                    "tr"
                );


            row.innerHTML = `

                <td>
                    ${index + 1}
                </td>

                <td>
                    <strong>
                        Game #${game.gameNumber}
                    </strong>
                </td>

                <td>
                    Court ${game.court}
                </td>

                <td class="history-players">

                    ${game.players.map(
                        (name, playerIndex) =>

                        `${playerIndex + 1}. ${name}`

                    ).join("<br>")}

                </td>

                <td>
                    ${game.date}
                </td>

                <td>
                    ${game.startTime || "N/A"}
                </td>

                <td>
                    ${game.endTime || game.time || "N/A"}
                </td>

                <td>
                    ${Number.isFinite(game.durationMs) ? formatElapsedDuration(game.durationMs) : (game.duration || "N/A")}
                </td>

                <td>

                    <span class="history-badge">

                        ${iconTag("circle-check")} Completed

                    </span>

                </td>

            `;

            const actionCell = document.createElement("td");
            actionCell.className = "history-action-cell";

            const deleteButton = document.createElement("button");
            deleteButton.type = "button";
            deleteButton.className = "history-delete-button";
            deleteButton.title = "Delete Game Record";
            deleteButton.setAttribute("aria-label", "Delete Game Record");
            deleteButton.dataset.gameId = game.id;
            deleteButton.innerHTML = '<svg class="lucide-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path><path d="M3 6h18"></path><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg><span>DELETE</span>';
            actionCell.appendChild(deleteButton);
            row.prepend(actionCell);

            table.appendChild(row);

        }
    );

}

function requestDeleteGameHistoryRecord(gameId) {
    if (typeof gameId !== "string" || !gameHistory.some(game => game && game.id === gameId)) {
        return;
    }

    const dialog = document.getElementById("historyDeleteDialog");
    if (!dialog || typeof dialog.showModal !== "function") {
        console.error("Unable to open the game history deletion confirmation.");
        return;
    }

    pendingHistoryDeleteId = gameId;
    dialog.showModal();
}

function deleteConfirmedGameHistoryRecord() {
    const gameId = pendingHistoryDeleteId;
    const game = gameHistory.find(record => record && record.id === gameId);
    pendingHistoryDeleteId = null;
    document.getElementById("historyDeleteDialog").close();

    if (!game) return;

    const affectedPlayers = new Set(
        Array.isArray(game.players)
            ? game.players.filter(name => typeof name === "string")
            : []
    );

    affectedPlayers.forEach(name => {
        const player = players.find(record => record.name === name);
        if (!player) return;

        if (player.paid && !Number.isFinite(player.paidAmount)) {
            player.paidAmount = getPlayerPaymentAmount(player);
        }
        player.games = Math.max(0, (Number(player.games) || 0) - 1);
    });

    gameHistory = gameHistory.filter(record => !record || record.id !== gameId);
    const activeGames = courts.filter(court => court.currentStarted).length;
    totalGames = Math.max(activeGames, totalGames - 1);

    saveData();
    renderAll();
}

function initializeHistoryDeleteDialog() {
    const dialog = document.getElementById("historyDeleteDialog");
    const historyTable = document.getElementById("historyTable");
    const cancelButton = document.getElementById("cancelHistoryDelete");
    const deleteButton = document.getElementById("confirmHistoryDelete");

    if (!dialog || !cancelButton || !deleteButton) return;

    if (historyTable) {
        historyTable.addEventListener("click", event => {
            if (!(event.target instanceof Element)) return;
            const button = event.target.closest(".history-delete-button");
            if (!button || !historyTable.contains(button)) return;
            requestDeleteGameHistoryRecord(button.dataset.gameId);
        });
    }

    cancelButton.addEventListener("click", () => dialog.close());
    deleteButton.addEventListener("click", deleteConfirmedGameHistoryRecord);
    dialog.addEventListener("close", () => {
        pendingHistoryDeleteId = null;
    });
}


/* =================================================
   CANCEL RESERVATION
================================================= */

function cancelReservation(
    reservationIndex
) {

    if (
        reservationIndex < 0
        ||
        reservationIndex >= reservations.length
    ) {

        return;

    }


    const reservation =
        reservations[
            reservationIndex
        ];


    const playerNames =
        reservation.players.join(
            ", "
        );


    const confirmation =
        confirm(
            "Cancel reservation for:\n\n" +
            playerNames +
            "?"
        );


    if (!confirmation) {

        return;

    }


    reservations.splice(
        reservationIndex,
        1
    );

    if (selectedReservationIndex === reservationIndex) {
        selectedReservationIndex = null;
        selectedPlayers = [];
    }
    else if (selectedReservationIndex !== null && selectedReservationIndex > reservationIndex) {
        selectedReservationIndex--;
    }


    saveData();

    renderAll();

}


/* =================================================
   PAYMENT
================================================= */

function getPlayerPaymentAmount(player) {
    if (player.paid && Number.isFinite(player.paidAmount)) {
        return Math.max(0, player.paidAmount);
    }

    return (Number(player.games) || 0) * paymentRate + playerFee;
}


function markAsPaid(
    playerName
) {

    const player =
        players.find(
            p =>
            p.name === playerName
        );


    if (!player) {

        return;

    }


    if (
        player.games === 0
        &&
        playerFee <= 0
    ) {

        alert(
            player.name +
            " has no games played yet."
        );

        return;

    }


    player.paid = true;


    selectedPlayers =
        selectedPlayers.filter(
            name => name !== playerName
        );


    if (replacementNewPlayer === playerName) {
        replacementNewPlayer = null;
    }


    saveData();

    renderAll();

}


function markAsUnpaid(
    playerName
) {

    const player =
        players.find(
            p =>
            p.name === playerName
        );


    if (!player) {

        return;

    }


    player.paid = false;
    delete player.paidAmount;


    saveData();

    renderAll();

}


/* =================================================
   PAYMENT LIST - TXT
================================================= */

function savePaymentList() {

    if (
        players.length === 0
    ) {

        alert(
            "There are no players to save."
        );

        return;

    }


    let content = "";


    content +=
        "NEW GUIDE BADMINTON ACADEMY\n";

    content +=
        "PLAYER PAYMENT LIST\n";

    content +=
        "Generated: " +
        new Date().toLocaleString() +
        "\n\n";


    content +=
        "Player\tGames Played\tRate / Game\tPlayer Fee\tTotal Amount\tStatus\n";


    players.forEach(
        player => {

            const totalAmount = getPlayerPaymentAmount(player);


            const status =
                player.paid
                ? "Paid"
                : "Unpaid";


            content +=
                player.name +
                "\t" +
                player.games +
                "\t₱" +
                paymentRate +
                "\t₱" +
                playerFee +
                "\t₱" +
                totalAmount +
                "\t" +
                status +
                "\n";

        }
    );


    const blob =
        new Blob(
            [content],
            {
                type:
                    "text/plain;charset=utf-8"
            }
        );


    const url =
        URL.createObjectURL(blob);


    const link =
        document.createElement("a");


    link.href = url;


    link.download =
        "NEW_GUIDE_Payment_List_" +
        getFileDate() +
        ".txt";


    document
        .body
        .appendChild(link);


    link.click();


    document
        .body
        .removeChild(link);


    URL.revokeObjectURL(url);


    alert(
        "Payment list saved successfully!"
    );

}


/* =================================================
   PAYMENT LIST - CSV
================================================= */

function savePaymentListCSV() {

    if (
        players.length === 0
    ) {

        alert(
            "There are no players to save."
        );

        return;

    }


    let csv = "";


    csv +=
        "Player,Games Played,Rate / Game,Player Fee,Total Amount,Status\n";


    players.forEach(
        player => {

            const totalAmount = getPlayerPaymentAmount(player);


            const status =
                player.paid
                ? "Paid"
                : "Unpaid";


            csv +=
                '"' +
                player.name.replace(
                    /"/g,
                    '""'
                ) +
                '",' +

                player.games +
                "," +

                paymentRate +
                "," +

                playerFee +
                "," +

                totalAmount +
                "," +

                status +
                "\n";

        }
    );


    const blob =
        new Blob(
            [csv],
            {
                type:
                    "text/csv;charset=utf-8;"
            }
        );


    const url =
        URL.createObjectURL(blob);


    const link =
        document.createElement("a");


    link.href = url;


    link.download =
        "NEW_GUIDE_Payment_List_" +
        getFileDate() +
        ".csv";


    document
        .body
        .appendChild(link);


    link.click();


    document
        .body
        .removeChild(link);


    URL.revokeObjectURL(url);


    alert(
        "Payment list downloaded as CSV!"
    );

}


/* =================================================
   UPDATE PAYMENT RATE
================================================= */

function updatePaymentRate() {

    const input =
        document.getElementById("paymentRateInput");

    if (!input) return;

    const newRate = Number(input.value);

    if (
        input.value.trim() === "" ||
        !Number.isFinite(newRate) ||
        newRate < 0
    ) {

        alert("Please enter a valid rate of ₱0 or higher.");

        input.value = paymentRate;

        return;

    }

    paymentRate =
        Math.round(newRate * 100) / 100;

    saveData();

    renderPayments();

    input.value = paymentRate;

    alert(
        "Rate per game updated to ₱" +
        paymentRate.toLocaleString() +
        "."
    );

}


/* =================================================
   FILE DATE
================================================= */

function getFileDate() {

    const now =
        new Date();


    const year =
        now.getFullYear();


    const month =
        String(
            now.getMonth() + 1
        ).padStart(
            2,
            "0"
        );


    const day =
        String(
            now.getDate()
        ).padStart(
            2,
            "0"
        );


    return (
        year +
        "-" +
        month +
        "-" +
        day
    );

}


/* =================================================
   PAYMENT RENDER
================================================= */

function renderPayments() {

    const table =
        document.getElementById(
            "paymentTable"
        );


    if (!table) {

        return;

    }


    const rateInput =
        document.getElementById("paymentRateInput");

    if (rateInput) {
        rateInput.value = paymentRate;
    }


    const searchInput =
        document.getElementById(
            "paymentSearch"
        );


    const searchTerm =
        searchInput
        ? searchInput.value
            .trim()
            .toLowerCase()
        : "";


    table.innerHTML = "";


    const filteredPlayers =
        players.filter(
            player =>
            player.name
                .toLowerCase()
                .includes(searchTerm)
        );


    let totalCollected = 0;

    let totalUnpaid = 0;


    players.forEach(
        player => {

            const amount = getPlayerPaymentAmount(player);


            if (player.paid) {

                totalCollected +=
                    amount;

            }

            else {

                totalUnpaid +=
                    amount;

            }

        }
    );


    animateCounter(
        document.getElementById("totalCollected"),
        totalCollected,
        value => "₱" + value.toLocaleString()
    );

    animateCounter(
        document.getElementById("totalUnpaid"),
        totalUnpaid,
        value => "₱" + value.toLocaleString()
    );


    if (
        filteredPlayers.length === 0
    ) {

        table.innerHTML = `

            <tr>

                <td
                    colspan="8"
                    style="
                        text-align:center;
                        color:#888;
                        padding:20px;
                    "
                >

                    ${
                        players.length === 0
                        ? "No players available."
                        : "No player found."
                    }

                </td>

            </tr>

        `;

        return;

    }


    const sorted =
        [...filteredPlayers].sort(
            (a, b) =>
            b.games - a.games
        );


    sorted.forEach(
        (player, index) => {

            const totalAmount = getPlayerPaymentAmount(player);


            const statusText =
                player.paid
                ? "Paid"
                : "Unpaid";


            const statusClass =
                player.paid
                ? "payment-paid"
                : "payment-unpaid";


            const row =
                document.createElement(
                    "tr"
                );


            row.innerHTML = `

                <td>
                    ${index + 1}
                </td>

                <td>
                    <strong>
                        ${player.name}
                    </strong>
                </td>

                <td>
                    ${player.games}
                </td>

                <td>
                    ₱${paymentRate}
                </td>

                <td>
                    ₱${playerFee}
                </td>

                <td>
                    <strong>
                        ₱${totalAmount.toLocaleString()}
                    </strong>
                </td>

                <td class="${statusClass}">

                    ${
                        player.paid
                        ? iconTag("badge-check") + " Paid"
                        : iconTag("circle-alert") + " Unpaid"
                    }

                </td>

                <td>

                    <div class="payment-actions">

                        <button
                            type="button"
                            class="btn-paid"
                            onclick="markAsPaid('${escapePlayerName(player.name)}')">

                            <span class="button-icon"><i data-lucide="badge-check"></i></span> Paid

                        </button>


                        <button
                            type="button"
                            class="btn-unpaid"
                            onclick="markAsUnpaid('${escapePlayerName(player.name)}')">

                            <span class="button-icon"><i data-lucide="circle-alert"></i></span> Unpaid

                        </button>

                    </div>

                </td>

            `;


            table.appendChild(row);

        }
    );

}


/* =================================================
   SAFE PLAYER NAME
================================================= */

function escapePlayerName(name) {

    return name
        .replace(
            /\\/g,
            "\\\\"
        )
        .replace(
            /'/g,
            "\\'"
        );

}


/* =================================================
   RENDER PLAYER LIST
================================================= */

function renderPlayers() {

    const list =
        document.getElementById(
            "playerList"
        );

    const completedGamesByPlayer =
        getCompletedGamesByPlayer();
    const highlightedPlayers = new Set(
        players
            .slice()
            .sort((a, b) =>
                (completedGamesByPlayer.get(a.name) || 0) -
                    (completedGamesByPlayer.get(b.name) || 0) ||
                a.name.localeCompare(b.name)
            )
            .slice(0, 4)
            .map(player => player.name)
    );


    if (
        players.length === 0
    ) {

        list.innerHTML = `

            <div class="empty">

                No players added yet.

            </div>

        `;


        document
            .getElementById(
                "selectedCount"
            )
            .textContent =
            selectedPlayers.length;


        updateReplacementUI();

        return;

    }


    list.innerHTML = "";


    players.forEach(
        player => {

            const status =
                getPlayerStatus(
                    player.name
                );


            const selected =
                selectedPlayers.includes(
                    player.name
                );


            const isReplacementOld =
                replacementOldPlayer ===
                player.name;


            const isReplacementNew =
                replacementNewPlayer ===
                player.name;


            const div =
                document.createElement(
                    "div"
                );


            div.className =
                "player";

            if (highlightedPlayers.has(player.name)) {

                div.classList.add(
                    "low-games-highlight"
                );

            }


            if (selected) {

                div.classList.add(
                    "selected"
                );

            }


            if (
                status === "playing"
            ) {

                div.classList.add(
                    "busy"
                );

            }


            if (
                status === "ready"
            ) {

                div.classList.add(
                    "ready"
                );

            }


            if (
                status === "reserved"
            ) {

                div.classList.add(
                    "reserved"
                );

                div.style.cursor = "pointer";

            }


            if (player.paid) {

                div.classList.add(
                    "paid-player"
                );

            }


            if (
                isReplacementOld
            ) {

                div.classList.add(
                    "replacement-old"
                );

            }


            if (
                isReplacementNew
            ) {

                div.classList.add(
                    "replacement-new"
                );

            }


            if (
                status === "playing"
                ||
                status === "waiting"
            ) {

                div.classList.add(
                    "can-replace"
                );

            }


            if (
                selected
                &&
                status === "playing"
            ) {

                div.classList.add(
                    "reservation-selected"
                );

            }


            div.onclick =
                function() {

                    togglePlayer(
                        player.name
                    );

                };


            let icon =
                iconTag("circle");


            if (player.paid) {

                icon = iconTag("wallet");

            }

            else if (
                isReplacementOld
            ) {

                icon = iconTag("rotate-ccw");

            }

            else if (
                isReplacementNew
            ) {

                icon = iconTag("arrow-right-left");

            }

            else if (
                selected
            ) {

                icon = iconTag("check");

            }

            else if (
                status === "playing"
            ) {

                icon = iconTag("trophy");

            }

            else if (
                status === "ready"
            ) {

                icon = iconTag("clock3");

            }

            else if (
                status === "reserved"
            ) {

                icon = iconTag("calendar-days");

            }

            let helper = "";


            if (player.paid) {

                helper =
                    "<div class=\"paid-label\">" + iconTag("badge-check") + " PAID — NOT AVAILABLE TO PLAY</div>";

            }

            else if (
                replacementOldPlayer ===
                player.name
            ) {

                helper =
                    "<div style=\"color:#dc3545;font-size:12px;font-weight:bold;margin-top:3px;\">Player to replace</div>";

            }

            else if (
                replacementNewPlayer ===
                player.name
            ) {

                helper =
                    "<div style=\"color:#075e3b;font-size:12px;font-weight:bold;margin-top:3px;\">Replacement player</div>";

            }

            else if (
                status === "playing"
                &&
                !replacementMode
            ) {

                helper =
                    "<div style=\"color:#1677c8;font-size:12px;margin-top:3px;\">Click to reserve for next game</div>";

            }

            else if (
                status === "playing"
                &&
                replacementMode
            ) {

                helper =
                    "<div style=\"color:#9a6b00;font-size:12px;margin-top:3px;\">Click to select for replacement</div>";

            }

            else if (
                status === "reserved"
            ) {

                helper =
                    "<div style=\"color:#2563eb;font-size:12px;font-weight:700;margin-top:3px;\">Select the whole reserved game from the Reservation page</div>";

            }

            const cautionIcon = highlightedPlayers.has(player.name)
                ? '<span class="low-games-caution" role="img" aria-label="One of the four players with the fewest completed games" title="One of the four players with the fewest completed games">' +
                    iconTag("triangle-alert") +
                    "</span>"
                : "";


            div.innerHTML = `

                <div>

                    <div class="player-name">

                        ${player.name}${cautionIcon}

                    </div>

                    <div class="player-games">

                        ${player.games} game(s)

                    </div>

                    ${helper}

                </div>

                <strong>

                    ${icon}

                </strong>

            `;


            list.appendChild(div);

        }
    );


    document
        .getElementById(
            "selectedCount"
        )
        .textContent =
        selectedPlayers.length;


    updateReplacementUI();

}


/* =================================================
   RENDER COURTS
================================================= */

function updateCourtCountLabel() {
    const label = document.getElementById("courtCountLabel");
    if (label) label.textContent = `${courts.length} COURT${courts.length === 1 ? "" : "S"}`;
}

function addCourt() {
    const newCourtNumber = courts.length + 1;
    courts.push({
        current: [],
        currentStarted: false,
        startedAt: null,
        maintenance: false
    });

    saveData();
    renderCourts();
    renderReservations();
    renderDashboard();
    updateCourtCountLabel();

    alert(`Court ${newCourtNumber} has been added successfully!`);
}

function toggleCourtMaintenance(index) {
    const court = courts[index];
    if (!court) return;

    if (court.current.length > 0 || court.currentStarted) {
        alert("Maintenance can only be changed when the court has no assigned players or active game.");
        return;
    }

    court.maintenance = !court.maintenance;
    saveData();
    renderAll();
}

// Remove a court only when it is completely empty and not in use.
function removeCourt(index) {
    if (!Number.isInteger(index) || index < 0 || index >= courts.length) return;

    const court = courts[index];
    if (court.current.length > 0 || court.currentStarted) {
        alert(`Court ${index + 1} cannot be removed while players are assigned or a game is active. Finish or cancel the game first.`);
        return;
    }

    if (courts.length <= 1) {
        alert("You must keep at least one court in the system.");
        return;
    }

    const confirmed = confirm(`Are you sure you want to remove Court ${index + 1}?`);
    if (!confirmed) return;

    courts.splice(index, 1);

    saveData();
    renderCourts();
    renderReservations();
    renderDashboard();
    updateCourtCountLabel();

    alert("Court removed successfully!");
}

function renderCourts() {

    const container =
        document.getElementById(
            "courts"
        );


    container.innerHTML = "";


    courts.forEach(
        (court, index) => {

            const div =
                document.createElement(
                    "div"
                );


            div.className =
                "court";


            let currentHTML = "";


            if (court.maintenance) {

                currentHTML = `
                    <div class="court-maintenance-message">
                        ${iconTag("wrench")}<br><br>
                        Court unavailable for maintenance
                    </div>
                `;

            }

            else if (
                court.current.length === 0
            ) {

                currentHTML = `

                    <div class="court-empty">

                        ${iconTag("trophy")}

                        <br><br>

                        Court Available

                    </div>

                `;

            }

            else {

                if (
                    court.currentStarted
                ) {

                    currentHTML = `

                        <strong>
                            Currently Playing
                        </strong>

                        <br><br>

                    `;

                }

                else {

                    currentHTML = `

                        <div class="ready-box">

                                ${iconTag("clock3")} Players Ready

                            <br>

                            Game has not started yet.

                        </div>

                    `;

                }


                court.current.forEach(
                    (name, playerIndex) => {

                        currentHTML += `

                            <div class="court-player">

                                ${playerIndex + 1}.

                                <strong>
                                    ${name}
                                </strong>

                            </div>

                        `;

                    }
                );

            }


            let reservationInfo = "";


            if (
                court.currentStarted
                &&
                reservations.length > 0
            ) {

                reservationInfo = `

                    <div style="
                        margin-top:12px;
                        padding:10px;
                        background:#e9f2ff;
                        border-radius:7px;
                        color:#1677c8;
                        font-weight:bold;
                    ">

                        ${iconTag("calendar-days")}
                        ${reservations.length}
                        reservation group(s) waiting — select players manually

                    </div>

                `;

            }


            let buttons = "";


            if (court.maintenance) {

                buttons = `
                    <button
                        type="button"
                        class="btn-green full-btn"
                        onclick="toggleCourtMaintenance(${index})">
                        <span class="button-icon"><i data-lucide="check"></i></span> Mark Available
                    </button>
                `;

            }

            else if (
                court.current.length === 0
            ) {

                buttons = `

                    <button
                        type="button"
                        class="btn-green full-btn"
                        onclick="startGame(${index})">

                        <span class="button-icon"><i data-lucide="play"></i></span> Start Game Here

                    </button>

                `;

            }

            else if (
                court.currentStarted === false
            ) {

                buttons = `

                    <button
                        type="button"
                        class="btn-green full-btn"
                        onclick="startGame(${index})">

                        <span class="button-icon"><i data-lucide="play"></i></span> Start Game

                    </button>

                `;

            }

            else {

                buttons = `

                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">

                        <button
                            type="button"
                            class="btn-red"
                            style="width:100%;"
                            onclick="finishGame(${index})">

                            <span class="button-icon"><i data-lucide="circle-check"></i></span> Finish Game

                        </button>

                        <button
                            type="button"
                            class="btn-gray"
                            style="width:100%;"
                            onclick="cancelGame(${index})">

                            <span class="button-icon"><i data-lucide="circle-x"></i></span> Cancel Game

                        </button>

                    </div>

                `;

            }


            let courtStatus =
                iconTag("circle-check") + " Available";

            if (court.maintenance) {
                courtStatus = iconTag("wrench") + " Maintenance";
            }

            else if (
                court.current.length > 0
                &&
                court.currentStarted
            ) {

                courtStatus =
                    iconTag("activity") + " Playing";

            }

            else if (
                court.current.length > 0
                &&
                !court.currentStarted
            ) {

                courtStatus =
                    iconTag("clock3") + " Ready";

            }


            div.innerHTML = `

                <div class="court-header" style="display:flex;align-items:center;justify-content:space-between;gap:10px;">

                    <strong>
                        Court ${index + 1}
                    </strong>

                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:flex-end;">
                        <span>
                            ${courtStatus}
                        </span>
                        ${court.current.length === 0 && !court.currentStarted && courts.length > 1 ? `
                            <button type="button" class="btn-red" style="padding:6px 10px;font-size:12px;" onclick="removeCourt(${index})">
                                <span class="button-icon"><i data-lucide="trash-2"></i></span> Remove Court
                            </button>
                        ` : ""}
                    </div>

                </div>


                <div class="court-body">

                    ${currentHTML}

                    ${reservationInfo}

                    ${buttons}

                </div>

            `;


            container.appendChild(div);

        }
    );

    renderLucideIcons();

}


/* =================================================
   SELECT RESERVED GAME AS A GROUP
================================================= */

function selectReservationGroup(index) {

    const reservation = reservations[index];

    if (!reservation) {
        return;
    }

    if (reservation.players.length !== 4) {
        alert(
            "This reservation does not contain exactly 4 players."
        );
        return;
    }

    const paidPlayers = reservation.players.filter(name => {
        const player = players.find(p => p.name === name);
        return player && player.paid;
    });

    if (paidPlayers.length > 0) {
        alert(
            "This reserved game cannot be selected because one or more players are already PAID.\n\n" +
            paidPlayers.join(", ")
        );
        return;
    }

    // Select all 4 reserved players together.
    const gamePlayers = [...reservation.players];

    // Find the first available court. A court is available when it has no
    // current players and is not currently playing a game.
    const availableCourtIndex = courts.findIndex(court =>
        court.current.length === 0 &&
        court.currentStarted === false &&
        !court.maintenance
    );

    if (availableCourtIndex === -1) {
        alert(
            "No available court right now.\n\n" +
            "The reserved game remains in the reservation queue. Select it again when a court becomes available."
        );
        return;
    }

    const availableCourt = courts[availableCourtIndex];

    // Move the entire reserved group to the available court automatically.
    availableCourt.current = gamePlayers;
    availableCourt.currentStarted = true;
    startCourtTimer(availableCourt);

    // Remove this complete reservation from the FIFO reservation queue.
    reservations.splice(index, 1);

    selectedPlayers = [];
    selectedReservationIndex = null;

    addGame(gamePlayers);
    totalGames++;
    queuePublicDisplaySound("court-assignment", availableCourtIndex);
    queuePublicDisplaySound("reservation-called", availableCourtIndex);
    queuePublicDisplaySound("new-game", availableCourtIndex);
    saveData();
    renderAll();

    showPage("queue");

    alert(
        "Reservation #" +
        (index + 1) +
        " started automatically on Court " +
        (availableCourtIndex + 1) +
        ".\n\n" +
        "All 4 reserved players are now playing."
    );
    updateCourtCountLabel();

}


/* =================================================
   RESERVATIONS
================================================= */

function renderReservations() {

    const container =
        document.getElementById(
            "reservationCourts"
        );


    container.innerHTML = "";


    let reservedPlayersCount = 0;


    reservations.forEach(
        reservation => {

            reservedPlayersCount +=
                reservation.players.length;

        }
    );


    let activeCourts = 0;


    courts.forEach(
        court => {

            if (
                court.current.length > 0
            ) {

                activeCourts++;

            }

        }
    );


    const availableCourts =
        courts.length -
        activeCourts;


    document
        .getElementById(
            "totalReservations"
        )
        .textContent =
        reservations.length;


    document
        .getElementById(
            "reservedPlayers"
        )
        .textContent =
        reservedPlayersCount;


    document
        .getElementById(
            "reservationAvailableCourts"
        )
        .textContent =
        availableCourts;


    document
        .getElementById(
            "reservationActiveCourts"
        )
        .textContent =
        activeCourts;


    if (
        reservations.length === 0
    ) {

        container.innerHTML = `

            <div class="section">

                <div class="no-reservation">

                    ${iconTag("calendar-days")}

                    <br><br>

                    <strong>
                        No reservations yet.
                    </strong>

                    <br><br>

                    Select 4 players from Queue & Courts while a game
                    is playing. Currently playing players can reserve their next game.

                </div>

            </div>

        `;

        renderLucideIcons();
        return;

    }


    reservations.forEach(
        (reservation, index) => {

            const div =
                document.createElement(
                    "div"
                );


            div.className =
                "reservation-card";

            if (selectedReservationIndex === index) {
                div.classList.add("reservation-selected");
            }


            let body = `

                <div style="
                    margin-bottom:15px;
                    color:#666;
                ">

                    <span class="queue-number">

                        ${index + 1}

                    </span>

                    <strong>

                        Queue Position #${index + 1}

                    </strong>

                    <br><br>

                    ${
                        index === 0

                        ?

                        `${iconTag("arrow-up-right")} Select this reserved game as one group when you are ready to start the next game.`

                        :

                        `${iconTag("clock3")} Waiting in the reservation queue. Select the group when you are ready to use it.`

                    }

                </div>

            `;


            reservation.players.forEach(
                (name, playerIndex) => {

                    body += `

                        <div class="reservation-player">

                            ${playerIndex + 1}.

                            <strong>
                                ${name}
                            </strong>

                        </div>

                    `;

                }
            );


            const isSelectedReservation =
                selectedReservationIndex === index &&
                selectedPlayers.length === reservation.players.length &&
                reservation.players.every(name => selectedPlayers.includes(name));

            body += `

                <button
                    type="button"
                    class="reservation-select-btn ${isSelectedReservation ? "selected" : ""}"
                    onclick="selectReservationGroup(${index})">

                    ${
                        isSelectedReservation
                        ? iconTag("badge-check") + " Reserved Game Selected (4 Players)"
                        : iconTag("trophy") + " Select This Reserved Game (4 Players)"
                    }

                </button>

                <button
                    type="button"
                    class="btn-red full-btn"
                    onclick="cancelReservation(${index})">

                    <span class="button-icon"><i data-lucide="circle-x"></i></span> Cancel Reservation

                </button>

            `;


            div.innerHTML = `

                <div class="reservation-header">

                    <strong>
                        Reservation #${index + 1}
                    </strong>

                    <span>

                        ${
                            index === 0
                            ? iconTag("arrow-right") + " NEXT"
                            : iconTag("calendar-days") + " FIFO"
                        }

                    </span>

                </div>


                <div class="reservation-body">

                    ${body}

                </div>

            `;


            container.appendChild(div);

        }
    );

    renderLucideIcons();

}


/* =================================================
   DASHBOARD
================================================= */

function renderDashboard() {

    let playing = 0;

    let reserved = 0;


    players.forEach(
        player => {

            const status =
                getPlayerStatus(
                    player.name
                );


            if (
                status === "playing"
            ) {

                playing++;

            }


            if (
                status === "reserved"
            ) {

                reserved++;

            }

        }
    );


    animateCounter(
        document.getElementById("dashTotalPlayers"),
        players.length,
        value => String(value)
    );

    animateCounter(
        document.getElementById("dashTotalGames"),
        totalGames,
        value => String(value)
    );

    animateCounter(
        document.getElementById("dashPlaying"),
        playing,
        value => String(value)
    );

    animateCounter(
        document.getElementById("dashReserved"),
        reserved,
        value => String(value)
    );

    renderPlayerRankings();
    renderDashboardTable();

}


function getCompletedGamesByPlayer() {

    const gameCounts = new Map(
        players.map(player => [player.name, 0])
    );

    if (gameHistory.length > 0) {
        gameHistory.forEach(game => {
            if (!game || !Array.isArray(game.players)) return;

            new Set(
                game.players.filter(name => typeof name === "string")
            ).forEach(name => {
                if (gameCounts.has(name)) {
                    gameCounts.set(name, gameCounts.get(name) + 1);
                }
            });
        });

        return gameCounts;
    }

    const currentlyPlaying = new Set(
        courts
            .filter(court => court.currentStarted)
            .reduce((names, court) => names.concat(court.current), [])
    );

    players.forEach(player => {
        const recordedGames = Number(player.games);
        const games = Number.isFinite(recordedGames)
            ? Math.max(0, recordedGames)
            : 0;
        gameCounts.set(
            player.name,
            Math.max(0, games - (currentlyPlaying.has(player.name) ? 1 : 0))
        );
    });

    return gameCounts;
}


function getRankedPlayers() {

    const gameCounts = getCompletedGamesByPlayer();
    const sortedPlayers = players
        .map(player => ({
            name: player.name,
            games: gameCounts.get(player.name) || 0
        }))
        .sort((a, b) =>
            b.games - a.games || a.name.localeCompare(b.name)
        );

    let previousGames = null;
    let previousRank = 0;

    return sortedPlayers.map((player, index) => {
        const rank = player.games === previousGames
            ? previousRank
            : index + 1;
        previousGames = player.games;
        previousRank = rank;

        return { ...player, rank };
    });
}


function getRankingStatus(rank, games) {

    if (games === 0) return "NEW PLAYER";
    if (rank === 1) return "ACADEMY LEADER";
    if (rank <= 3) return "TOP 3";
    return "RANKED";

}


function getOrdinalPlace(rank) {

    if (rank === 1) return "1ST PLACE";
    if (rank === 2) return "2ND PLACE";
    if (rank === 3) return "3RD PLACE";
    return rank + "TH PLACE";

}


function renderPlayerRankings() {

    const topPlayersContainer = document.getElementById("topPlayers");
    const table = document.getElementById("rankingsTable");
    if (!topPlayersContainer || !table) return;

    const rankedPlayers = getRankedPlayers();
    topPlayersContainer.replaceChildren();
    table.replaceChildren();

    if (rankedPlayers.length === 0) {
        const empty = document.createElement("div");
        empty.className = "rankings-empty";
        const icon = document.createElement("i");
        icon.dataset.lucide = "users-round";
        const message = document.createElement("span");
        message.textContent = "Register players to start the leaderboard.";
        empty.append(icon, message);
        topPlayersContainer.appendChild(empty);
    } else {
        const podiumIcons = ["crown", "medal", "award"];
        rankedPlayers.slice(0, 3).forEach((player, index) => {
            const card = document.createElement("article");
            card.className = "top-player-card podium-" + (index + 1);

            const iconWrap = document.createElement("span");
            iconWrap.className = "podium-icon";
            const icon = document.createElement("i");
            icon.dataset.lucide = podiumIcons[index];
            iconWrap.appendChild(icon);

            const place = document.createElement("span");
            place.className = "podium-place";
            place.textContent = getOrdinalPlace(player.rank);

            const name = document.createElement("strong");
            name.className = "podium-player-name";
            name.textContent = player.name;

            const games = document.createElement("span");
            games.className = "podium-games";
            games.textContent = player.games + (player.games === 1 ? " completed game" : " completed games");

            card.append(iconWrap, place, name, games);
            topPlayersContainer.appendChild(card);
        });
    }

    const searchInput = document.getElementById("rankingSearch");
    const sortControl = document.getElementById("rankingSort");
    const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : "";
    const sortOrder = sortControl ? sortControl.value : "most";

    const visiblePlayers = rankedPlayers
        .filter(player => player.name.toLowerCase().includes(searchTerm))
        .sort((a, b) => {
            const gameOrder = sortOrder === "least"
                ? a.games - b.games
                : b.games - a.games;
            return gameOrder || a.name.localeCompare(b.name);
        });

    if (visiblePlayers.length === 0) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");
        cell.colSpan = 4;
        cell.className = "rankings-no-results";
        cell.textContent = rankedPlayers.length === 0
            ? "No players are registered yet."
            : "No players match your search.";
        row.appendChild(cell);
        table.appendChild(row);
    } else {
        visiblePlayers.forEach(player => {
            const row = document.createElement("tr");

            const rank = document.createElement("td");
            rank.className = "ranking-number";
            rank.textContent = String(player.rank);

            const name = document.createElement("td");
            name.className = "ranking-name";
            name.textContent = player.name;

            const games = document.createElement("td");
            games.className = "ranking-game-count";
            games.textContent = String(player.games);

            const statusCell = document.createElement("td");
            const status = document.createElement("span");
            status.className = "ranking-status status-rank-" +
                (player.games === 0 ? "new" : player.rank <= 3 ? "top" : "standard");
            status.textContent = getRankingStatus(player.rank, player.games);
            statusCell.appendChild(status);

            row.append(rank, name, games, statusCell);
            table.appendChild(row);
        });
    }

    renderLucideIcons();

}


function showAllRankedPlayers() {

    const searchInput = document.getElementById("rankingSearch");
    const sortControl = document.getElementById("rankingSort");
    if (searchInput) searchInput.value = "";
    if (sortControl) sortControl.value = "most";
    renderPlayerRankings();

}


/* =================================================
   SEARCH
================================================= */

function searchPlayers() {

    renderDashboardTable();

}


/* =================================================
   DASHBOARD TABLE
================================================= */

function renderDashboardTable() {

    const table =
        document.getElementById(
            "dashboardTable"
        );


    const searchInput =
        document.getElementById(
            "playerSearch"
        );


    const searchTerm =
        searchInput
        ? searchInput.value
            .trim()
            .toLowerCase()
        : "";


    table.innerHTML = "";


    const filteredPlayers =
        players.filter(
            player =>
            player.name
                .toLowerCase()
                .includes(searchTerm)
        );


    if (
        filteredPlayers.length === 0
    ) {

        table.innerHTML = `

            <tr>

                <td
                    colspan="5"
                    style="
                        text-align:center;
                        color:#888;
                        padding:20px;
                    "
                >

                    ${
                        players.length === 0
                        ? "No players available."
                        : "No player found."
                    }

                </td>

            </tr>

        `;

        return;

    }


    const sorted =
        [...filteredPlayers].sort(
            (a, b) =>
            b.games - a.games
        );


    sorted.forEach(
        (player, index) => {

            const status =
                getPlayerStatus(
                    player.name
                );


            const court =
                getPlayerCourt(
                    player.name
                );


            let statusText =
                "Waiting";


            let statusClass =
                "status-waiting";


            let courtText =
                "-";


            if (
                status === "playing"
            ) {

                statusText =
                    "Playing";

                statusClass =
                    "status-playing";

                courtText =
                    "Court " + court;

            }

            else if (
                status === "ready"
            ) {

                statusText =
                    "Ready";

                statusClass =
                    "status-ready";

                courtText =
                    "Court " + court;

            }

            else if (
                status === "reserved"
            ) {

                statusText =
                    "Reserved";

                statusClass =
                    "status-reserved";

                courtText =
                    "Next Available";

            }


            const row =
                document.createElement(
                    "tr"
                );


            row.innerHTML = `

                <td>
                    ${index + 1}
                </td>

                <td>
                    <strong>
                        ${player.name}
                    </strong>
                </td>

                <td>
                    <strong>
                        ${player.games}
                    </strong>
                </td>

                <td class="${statusClass}">
                    ${statusText}
                </td>

                <td>
                    ${courtText}
                </td>

            `;


            table.appendChild(row);

        }
    );

}


/* =================================================
   STATISTICS
================================================= */

function updateStatistics() {

    let playing = 0;

    let reserved = 0;

    let ready = 0;


    players.forEach(
        player => {

            const status =
                getPlayerStatus(
                    player.name
                );


            if (
                status === "playing"
            ) {

                playing++;

            }


            if (
                status === "reserved"
            ) {

                reserved++;

            }


            if (
                status === "ready"
            ) {

                ready++;

            }

        }
    );


    let activeCourts = 0;


    courts.forEach(
        court => {

            if (
                court.current.length > 0
            ) {

                activeCourts++;

            }

        }
    );


    const waiting =
        players.length
        -
        playing
        -
        reserved
        -
        ready;


    animateCounter(
        document.getElementById("totalPlayers"),
        players.length,
        value => String(value)
    );

    animateCounter(
        document.getElementById("waitingPlayers"),
        Math.max(waiting, 0),
        value => String(value)
    );

    animateCounter(
        document.getElementById("activeCourts"),
        activeCourts,
        value => String(value)
    );

    animateCounter(
        document.getElementById("totalGames"),
        totalGames,
        value => String(value)
    );

}


/* =================================================
   RENDER EVERYTHING
================================================= */

function renderAll() {

    renderPlayers();

    renderCourts();

    renderReservations();

    updateStatistics();

    renderDashboard();

    updateCourtCountLabel();

    renderPayments();

    renderHistory();

    updateStorageStatus();

    publishPublicDisplay();

    renderLucideIcons();

}


/* =================================================
   RESET ALL
================================================= */

function resetAll() {

    const confirmation =
        confirm(
            "Are you sure you want to reset everything?\n\nThis will also delete the saved data from this browser."
        );


    if (!confirmation) {

        return;

    }


    players = [];

    selectedPlayers = [];

    replacementOldPlayer = null;

    replacementNewPlayer = null;

    replacementMode = false;

    selectedReservationIndex = null;

    totalGames = 0;

    paymentRate = 30;

    reservations = [];

    gameHistory = [];


    courts = [
        {
            current: [],
            currentStarted: false,
            startedAt: null,
            maintenance: false
        }
    ];


    localStorage.removeItem(
        STORAGE_KEY
    );


    const searchInput =
        document.getElementById(
            "playerSearch"
        );


    if (searchInput) {

        searchInput.value = "";

    }


    const paymentSearch =
        document.getElementById(
            "paymentSearch"
        );


    if (paymentSearch) {

        paymentSearch.value = "";

    }


    renderAll();


    alert(
        "All data has been reset."
    );

}


/* =================================================
   INITIALIZE
================================================= */

loadData();

initializePublicDisplaySync();

initializeHistoryDeleteDialog();

renderAll();

if (document.readyState === "complete") {
    renderLucideIcons();
} else {
    window.addEventListener("load", renderLucideIcons, { once: true });
}

