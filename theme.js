const THEME_STORAGE_KEY = "newGuideBadmintonAcademyTheme";
const THEME_CHANNEL_NAME = "newGuideBadmintonAcademyThemeSync";
const VALID_THEMES = new Set(["dark", "light"]);

let themeChannel = null;

function applyTheme(theme) {
    const selectedTheme = VALID_THEMES.has(theme) ? theme : "dark";
    document.documentElement.dataset.theme = selectedTheme;

    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
        themeColor.content = selectedTheme === "light" ? "#F3F7FC" : "#080A12";
    }

    const toggle = document.getElementById("themeToggle");
    if (toggle) {
        const nextTheme = selectedTheme === "dark" ? "light" : "dark";
        const icon = document.createElement("i");
        icon.dataset.lucide = nextTheme === "light" ? "sun" : "moon";

        const label = document.createElement("span");
        label.textContent = nextTheme === "light" ? "Light mode" : "Dark mode";

        toggle.replaceChildren(icon, label);
        toggle.setAttribute("aria-label", "Switch to " + nextTheme + " theme");
        toggle.title = "Switch to " + nextTheme + " theme";

        if (window.lucide && typeof window.lucide.createIcons === "function") {
            window.lucide.createIcons({
                attrs: { class: "lucide-icon" },
                root: toggle
            });
        }
    }
}

function readSavedTheme() {
    try {
        const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
        return VALID_THEMES.has(savedTheme) ? savedTheme : "dark";
    } catch (error) {
        console.error("Unable to read the saved color theme:", error);
        return "dark";
    }
}

function saveTheme(theme) {
    try {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (error) {
        console.error("Unable to save the selected color theme:", error);
    }
}

applyTheme(readSavedTheme());

function initializeThemeToggle() {
    applyTheme(document.documentElement.dataset.theme);

    const toggle = document.getElementById("themeToggle");
    if (toggle) {
        toggle.addEventListener("click", () => {
            const nextTheme = document.documentElement.dataset.theme === "dark"
                ? "light"
                : "dark";
            applyTheme(nextTheme);
            saveTheme(nextTheme);

            if (themeChannel) {
                themeChannel.postMessage({ type: "theme", theme: nextTheme });
            }
        });
    }

    window.addEventListener("storage", event => {
        if (event.key === THEME_STORAGE_KEY && VALID_THEMES.has(event.newValue)) {
            applyTheme(event.newValue);
        }
    });

    if (typeof window.BroadcastChannel === "function") {
        themeChannel = new window.BroadcastChannel(THEME_CHANNEL_NAME);
        themeChannel.onmessage = event => {
            if (
                event.data &&
                event.data.type === "theme" &&
                VALID_THEMES.has(event.data.theme)
            ) {
                applyTheme(event.data.theme);
            }
        };
    }
}

if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initializeThemeToggle, { once: true });
} else {
    initializeThemeToggle();
}
