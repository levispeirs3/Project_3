// Live sports data comes straight from ESPN's public API (no key needed)
const ESPN_SITE = "https://site.web.api.espn.com/apis/site/v2/sports";
const ESPN_STANDINGS = "https://site.web.api.espn.com/apis/v2/sports";
const PLACEHOLDER_HEADSHOT = "./images/placeholder_pic1.png";
const GAMES_TO_SHOW = 5;

// ESPN groups each league under its sport
const LEAGUE_PATHS = {
    nfl: "football/nfl",
    nba: "basketball/nba",
    mlb: "baseball/mlb",
    nhl: "hockey/nhl"
};

// Holds the teams for each league. Rosters and games get added to a team the first time they are needed
const globalDataObject = {};

// Page elements. The home page only has the spotlight, and page2 only has the rest
const leagueDropdown = document.getElementById("league-dropdown");
const teamDropdown = document.getElementById("team-list");
const viewDropdown = document.getElementById("roster-dropdown");
const cardsContainer = document.getElementById("cards-outer-container");
const paginationWrapper = document.getElementById("pagination-wrapper");
const spotlight = document.getElementById("spotlight-player");


///////////////// Getting data from ESPN //////////////////
//////////////////////////////////////////////////////////

async function getJson(url) {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`ESPN returned ${response.status} for ${url}`);
    }
    return response.json();
}

// Standings are split into conferences/divisions, so look through every group for its teams
function collectTeams(group, league) {
    const entries = group.standings?.entries || [];
    const teams = entries.map(({ team }) => ({
        id: team.id,
        league: league,
        name: team.displayName,
        nickname: team.name,
        abbreviation: team.abbreviation,
        location: team.location,
        logo: team.logos?.[0]?.href || ""
    }));
    const childTeams = (group.children || []).flatMap(child => collectTeams(child, league));
    return teams.concat(childTeams);
}

// Get every team in a league (ESPN's own team list blocks browsers, but its standings do not)
async function loadLeague(league) {
    const data = await getJson(`${ESPN_STANDINGS}/${LEAGUE_PATHS[league]}/standings`);
    const teams = collectTeams(data, league);
    teams.sort((a, b) => a.name.localeCompare(b.name));
    globalDataObject[league] = { teams };
}

// Get a team's roster and color
async function loadRoster(team) {
    if (team.roster) return;

    const data = await getJson(`${ESPN_SITE}/${LEAGUE_PATHS[team.league]}/teams/${team.id}/roster`);

    // Some leagues group players by position and others are one flat list
    const players = (data.athletes || []).flatMap(entry => entry.items || [entry]);

    team.color = data.team?.color ? `#${data.team.color}` : "#ccc";
    team.roster = players.map(player => ({
        fullName: player.fullName,
        headshot: player.headshot?.href || PLACEHOLDER_HEADSHOT,
        jersey: player.jersey || "--",
        position: player.position?.displayName || "--",
        height: player.height ? `${player.height} in` : "--",
        weight: player.weight ? `${player.weight} lb` : "--",
        age: player.age || "--"
    }));
}

// Get a team's most recent finished games
async function loadRecentGames(team) {
    if (team.recent_games) return;

    const url = `${ESPN_SITE}/${LEAGUE_PATHS[team.league]}/teams/${team.id}/schedule`;
    const finishedGames = new Map();

    function addFinishedGames(data) {
        (data.events || []).forEach(event => {
            if (event.competitions[0].status.type.completed) {
                finishedGames.set(event.id, event);
            }
        });
    }

    const current = await getJson(url);
    addFinishedGames(current);

    // If there aren't enough games yet (like in the offseason), look further back.
    // seasontype 2 is the regular season and 3 is the playoffs
    const year = current.requestedSeason?.year;
    const olderSchedules = year
        ? [[year, 2], [year - 1, 3], [year - 1, 2]]
        : [];

    for (const [season, type] of olderSchedules) {
        if (finishedGames.size >= GAMES_TO_SHOW) break;
        addFinishedGames(await getJson(`${url}?season=${season}&seasontype=${type}`));
    }

    team.recent_games = [...finishedGames.values()]
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .slice(0, GAMES_TO_SHOW)
        .map(event => ({
            date: new Date(event.date).toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" }),
            shortName: event.shortName,
            scores: event.competitions[0].competitors.map(competitor => ({
                teamId: competitor.team.id,
                team: competitor.team.displayName,
                logo: competitor.team.logos?.[0]?.href || "",
                score: competitor.score?.displayValue ?? "--",
                winner: competitor.winner === true
            }))
        }));
}


///////////////// Sports page (page2) /////////////////////
//////////////////////////////////////////////////////////

function showMessage(message) {
    cardsContainer.innerHTML = `<p class="placeholder-message">${message}</p>`;
    paginationWrapper.innerHTML = "";
}

async function setUpSportsPage() {
    leagueDropdown.addEventListener("change", () => {
        makeTeamList(leagueDropdown.value);
        updateCards();
    });
    teamDropdown.addEventListener("change", updateCards);
    viewDropdown.addEventListener("change", updateCards);

    showMessage("Loading teams...");

    // Load every league at once. If one fails, the others still work
    const leagues = Object.keys(LEAGUE_PATHS);
    const results = await Promise.allSettled(leagues.map(loadLeague));
    results.forEach(result => {
        if (result.status === "rejected") console.error(result.reason);
    });

    // The user may have already picked a league while the teams were loading
    if (leagueDropdown.value) makeTeamList(leagueDropdown.value);
    updateCards();
}

// Populate the teams dropdown select menu on page2
function makeTeamList(league) {
    teamDropdown.innerHTML = `<option value="" disabled selected>Team</option>`;

    (globalDataObject[league]?.teams || []).forEach(team => {
        const option = document.createElement("option");
        option.textContent = team.name;
        option.value = team.id;
        teamDropdown.appendChild(option);
    });
}

// Goes up each time the cards update, so a slow response can't replace a newer choice
let latestUpdate = 0;

// This updates the cards based on what is picked in dropdown menu and searched in the search bar
async function updateCards() {
    const thisUpdate = ++latestUpdate;
    const league = leagueDropdown.value;
    const view = viewDropdown.value;

    if (league && !globalDataObject[league]) {
        showMessage("Could not load teams for this league. Please refresh the page to try again.");
        return;
    }

    const team = globalDataObject[league]?.teams.find(t => t.id === teamDropdown.value);

    if (!team) {
        showMessage("Please select a team to view info");
        return;
    }

    showMessage("Loading...");

    try {
        if (view === "roster") {
            await loadRoster(team);
        } else {
            await loadRecentGames(team);
        }
    } catch (error) {
        console.error(error);
        if (thisUpdate === latestUpdate) {
            showMessage("Could not load this team. Please try again later.");
        }
        return;
    }

    if (thisUpdate !== latestUpdate) return;

    if (view === "roster") {
        displayTeamRoster(team);
    } else {
        displayRecentGames(team);
    }
}

// Clear the old cards and add the team's logo and name
function showTeamHeader(team) {
    cardsContainer.innerHTML = "";
    paginationWrapper.innerHTML = "";

    const header = document.createElement("div");
    header.className = "team-header";
    header.innerHTML = `
        <img src="${team.logo}" alt="${team.name} logo" class="header-team-logo">
        <h2 class="team-name">${team.name}</h2>
    `;
    cardsContainer.appendChild(header);
}

function displayRecentGames(team) {
    showTeamHeader(team);

    if (team.recent_games.length === 0) {
        cardsContainer.insertAdjacentHTML("beforeend", `<p class="placeholder-message">No recent games found.</p>`);
        return;
    }

    team.recent_games.forEach(game => {
        const card = document.createElement("div");

        // ESPN lists the home team first, so this shows the away team first
        const [team2, team1] = game.scores;

        // Determine if selected team won. No winner means it was a tie
        const selectedTeamScore = game.scores.find(s => s.teamId === team.id);
        let outcomeClass = "tie";
        if (game.scores.some(s => s.winner)) {
            outcomeClass = selectedTeamScore?.winner ? "win" : "loss";
        }
        card.className = `game-card ${outcomeClass}`;

        card.innerHTML = `
            <div id="list-date"><h3>${game.date}</h3></div>
            <div id="list-shortName"><p>${game.shortName}</p></div>

            <div id="list-team-name-1" class="team-score">
                <img src="${team1.logo}" alt="${team1.team} logo" class="team-logo">
                <p class="${team1.winner ? 'winner' : ''}">${team1.team}: ${team1.score}</p>
            </div>

            <div id="list-team-name-2" class="team-score">
                <img src="${team2.logo}" alt="${team2.team} logo" class="team-logo">
                <p class="${team2.winner ? 'winner' : ''}">${team2.team}: ${team2.score}</p>
            </div>
        `;
        cardsContainer.appendChild(card);
    });
}

function displayTeamRoster(team, page = 1) {
    showTeamHeader(team);

    // Pagination logic
    const players = team.roster;
    const playersPerPage = 12;
    const totalPages = Math.ceil(players.length / playersPerPage);
    const startIndex = (page - 1) * playersPerPage;
    const paginatedPlayers = players.slice(startIndex, startIndex + playersPerPage);

    paginatedPlayers.forEach(player => {
        const card = document.createElement("div");
        card.className = "player-card";
        card.style.border = `2px solid ${team.color}`;

        // Removed background for the placeholder img of player headshot - UTD presentation
        card.innerHTML = `
            <div id="list-headshot"><img src="${player.headshot}" onerror="this.onerror=null;this.src='${PLACEHOLDER_HEADSHOT}';" alt="Headshot of ${player.fullName}" class="player-headshot"></div>
            <div id="list-jersey"><h2>#${player.jersey}</h2></div>
            <div id="list-name"><h3>${player.fullName}</h3></div>
            <div id="list-position"><p>Position: ${player.position}</p></div>
            <div id="list-height"><p>Height: ${player.height}</p></div>
            <div id="list-weight"><p>Weight: ${player.weight}</p></div>
            <div id="list-age"><p>Age: ${player.age}</p></div>
        `;
        cardsContainer.appendChild(card);
    });

    // Add pagination controls
    if (totalPages > 1) {
        const pagination = document.createElement("div");
        pagination.className = "pagination-controls";

        pagination.innerHTML = `
            <button ${page === 1 ? "disabled" : ""} id="prev-page">Previous</button>
            <span>Page ${page} of ${totalPages}</span>
            <button ${page === totalPages ? "disabled" : ""} id="next-page">Next</button>
        `;

        paginationWrapper.appendChild(pagination);

        document.getElementById("prev-page").addEventListener("click", () => {
            displayTeamRoster(team, page - 1);
        });
        document.getElementById("next-page").addEventListener("click", () => {
            displayTeamRoster(team, page + 1);
        });
    }
}

// Switch the cards between grid and list view
function setUpViewButtons() {
    const gridBtn = document.getElementById("grid-view-btn");
    const listBtn = document.getElementById("list-view-btn");

    function setActiveView(view) {
        const isGrid = view === "grid";
        cardsContainer.classList.toggle("grid-view", isGrid);
        cardsContainer.classList.toggle("list-view", !isGrid);
        gridBtn.classList.toggle("active", isGrid);
        listBtn.classList.toggle("active", !isGrid);
    }

    gridBtn.addEventListener("click", () => setActiveView("grid"));
    listBtn.addEventListener("click", () => setActiveView("list"));
    setActiveView("grid"); // Default view
}

// Search bar functionality
function setUpSearch() {
    const searchBar = document.getElementById("team-search");

    document.getElementById("search-button").addEventListener("click", () => searchForTeam(searchBar.value));
    searchBar.addEventListener("keydown", event => {
        if (event.key === "Enter") searchForTeam(searchBar.value);
    });
}

function searchForTeam(text) {
    const query = text.trim().toLowerCase();
    if (!query) return;

    // Always search the leagues in the same order
    const allTeams = Object.keys(LEAGUE_PATHS).flatMap(league => globalDataObject[league]?.teams || []);

    // Check for an exact abbreviation first (like "LAC"), then look in the full name
    const team = allTeams.find(t => t.abbreviation.toLowerCase() === query)
        || allTeams.find(t => t.name.toLowerCase().includes(query));

    if (!team) {
        latestUpdate++; // Ignore any team that is still loading
        showMessage("No teams found matching your search.");
        return;
    }

    // Match the dropdowns to the team that was found, then show it
    leagueDropdown.value = team.league;
    makeTeamList(team.league);
    teamDropdown.value = team.id;
    updateCards();
}


///////////////// Player of the week //////////////////////
//////////////////////////////////////////////////////////

function pickRandom(list) {
    return list[Math.floor(Math.random() * list.length)];
}

// Pick a random league, then a random team, then a random player
async function showRandomPlayer() {
    try {
        const league = pickRandom(Object.keys(LEAGUE_PATHS));
        await loadLeague(league);
        const team = pickRandom(globalDataObject[league].teams);
        await loadRoster(team);
        const player = pickRandom(team.roster);

        spotlight.innerHTML = `
            <img src="${player.headshot}" onerror="this.onerror=null;this.src='${PLACEHOLDER_HEADSHOT}';" alt="${player.fullName}" style="width:150px;">
            <div id="random-player-name">
                <h3>${player.fullName}</h3>
                <h2>#${player.jersey}</h2>
                <p>${team.name}<img src="${team.logo}" alt="${team.name} logo"></p>
            </div>
            <div id="random-player-info">
                <p><strong>Position:</strong>&nbsp;${player.position}</p>
                <p><strong>League:</strong>&nbsp;${league.toUpperCase()}</p>
                <p><strong>Height:</strong>&nbsp;${player.height}</p>
                <p><strong>Weight:</strong>&nbsp;${player.weight}</p>
                <p><strong>Age:</strong>&nbsp;${player.age}</p>
            </div>
        `;
    } catch (error) {
        console.error(error);
        spotlight.innerHTML = "<p>Could not load a player right now.</p>";
    }
}


// Only run the parts that belong to the page we are on
if (spotlight) {
    showRandomPlayer();
}
if (cardsContainer) {
    setUpViewButtons();
    setUpSearch();
    setUpSportsPage();
}

// --- Dark Mode --- //   
document.addEventListener("DOMContentLoaded", function () {
    const toggleButton = document.getElementById('toggle-dark-mode');
  
    // Check if the button exists
  //   if (toggleButton) {
        // Apply saved mode from localStorage
        const isDarkMode = localStorage.getItem('darkMode') === 'true';
        if (isDarkMode) {
            document.body.classList.add('dark-mode');
            toggleButton.textContent = "Dark Mode: ON";
        } else {
            toggleButton.textContent = "Dark Mode: OFF";
        }
  
        toggleButton.addEventListener('click', () => {
            document.body.classList.toggle('dark-mode');
            const isDark = document.body.classList.contains('dark-mode');
            localStorage.setItem('darkMode', isDark);
            toggleButton.textContent = isDark ? "Dark Mode: ON" : "Dark Mode: OFF";
        });
  //   } else {
  //       console.warn("Dark mode toggle button not found in the DOM.");
  //   }
  });


// We used AI in helping with the functionality of the functions and other js needs