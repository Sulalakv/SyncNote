document.addEventListener("DOMContentLoaded", function () {

    // ==========================================
    // ELEMENTS
    // ==========================================

    const roomElement = document.getElementById("room");
    const copyButton = document.getElementById("copy");

    const statusText = document.getElementById("status");
    const statusDot = document.getElementById("dot");

    const nameInput = document.getElementById("name");
    const joinButton = document.getElementById("join");

    const userCount = document.getElementById("count");
    const usersContainer = document.getElementById("users");

    const titleInput = document.getElementById("title");
    const contentInput = document.getElementById("content");

    const saveStatus = document.getElementById("save");
    const wordCounter = document.getElementById("words");

    const toast = document.getElementById("toast");


    // ==========================================
    // CHECK ELEMENTS
    // ==========================================

    console.log("SyncNote app.js loaded");

    console.log("Join button:", joinButton);
    console.log("Room element:", roomElement);
    console.log("Content editor:", contentInput);


    if (!joinButton) {
        console.error("ERROR: Join button not found!");
        return;
    }


    // ==========================================
    // ROOM ID
    // ==========================================

    const params =
        new URLSearchParams(window.location.search);

    let roomId =
        params.get("room");


    if (!roomId) {

        roomId =
            Math.random()
                .toString(36)
                .substring(2, 8)
                .toUpperCase();

        const newUrl =
            window.location.pathname +
            "?room=" +
            encodeURIComponent(roomId);

        window.history.replaceState(
            {},
            "",
            newUrl
        );
    }


    roomElement.textContent = roomId;


    // ==========================================
    // USERNAME
    // ==========================================

    let username =
        params.get("user") || "";

    nameInput.value = username;


    // ==========================================
    // WEBSOCKET
    // ==========================================

    let socket = null;


    // ==========================================
    // TOAST
    // ==========================================

    function showToast(message) {

        if (!toast) return;

        toast.textContent = message;

        toast.classList.add("show");

        setTimeout(function () {

            toast.classList.remove("show");

        }, 2500);
    }


    // ==========================================
    // WORD COUNT
    // ==========================================

    function updateWordCount() {

        if (!contentInput || !wordCounter) {
            return;
        }

        const text =
            contentInput.value.trim();

        const count =
            text.length > 0
                ? text.split(/\s+/).length
                : 0;

        wordCounter.textContent =
            count +
            " word" +
            (count === 1 ? "" : "s");
    }


    // ==========================================
    // ONLINE USERS
    // ==========================================

    function renderUsers(users) {

        if (!usersContainer) {
            return;
        }

        usersContainer.innerHTML = "";

        userCount.textContent =
            users.length;


        users.forEach(function (user) {

            const chip =
                document.createElement("div");

            chip.className =
                "user-chip";


            const dot =
                document.createElement("i");


            const name =
                document.createElement("span");


            dot.style.width = "7px";
            dot.style.height = "7px";
            dot.style.borderRadius = "50%";
            dot.style.background = "#2dcc7c";
            dot.style.display = "inline-block";


            name.textContent = user;


            chip.appendChild(dot);
            chip.appendChild(name);


            usersContainer.appendChild(chip);

        });
    }


    // ==========================================
    // JOIN ROOM
    // ==========================================

    function joinRoom() {

        console.log(
            "JOIN ROOM BUTTON CLICKED"
        );


        username =
            nameInput.value.trim();


        if (!username) {

            alert(
                "Please enter your name first."
            );

            nameInput.focus();

            return;
        }


        // Close previous socket

        if (socket) {

            try {
                socket.close();
            } catch (error) {
                console.log(error);
            }

            socket = null;
        }


        // WebSocket protocol

        const protocol =
            window.location.protocol === "https:"
                ? "wss"
                : "ws";


        const wsUrl =
            protocol +
            "://" +
            window.location.host +
            "/ws/" +
            encodeURIComponent(roomId) +
            "?username=" +
            encodeURIComponent(username);


        console.log(
            "Connecting to:",
            wsUrl
        );


        statusText.textContent =
            "Connecting...";

        statusDot.style.background =
            "#f0a22e";


        // ======================================
        // CREATE SOCKET
        // ======================================

        try {

            socket =
                new WebSocket(wsUrl);

        } catch (error) {

            console.error(
                "WebSocket creation error:",
                error
            );

            statusText.textContent =
                "Connection error";

            statusDot.style.background =
                "#ef4444";

            return;
        }


        // ======================================
        // SOCKET OPEN
        // ======================================

        socket.onopen =
            function () {

                console.log(
                    "WEBSOCKET CONNECTED"
                );


                statusText.textContent =
                    "Connected";


                statusDot.style.background =
                    "#2dcc7c";


                saveStatus.textContent =
                    "Live";


                const newUrl =
                    window.location.pathname +
                    "?room=" +
                    encodeURIComponent(roomId) +
                    "&user=" +
                    encodeURIComponent(username);


                window.history.replaceState(
                    {},
                    "",
                    newUrl
                );


                showToast(
                    "Successfully joined room!"
                );
            };


        // ======================================
        // SOCKET MESSAGE
        // ======================================

        socket.onmessage =
            function (event) {

                console.log(
                    "SERVER MESSAGE:",
                    event.data
                );


                let message;


                try {

                    message =
                        JSON.parse(
                            event.data
                        );

                } catch (error) {

                    console.error(
                        "Invalid JSON:",
                        error
                    );

                    return;
                }


                // ------------------------------
                // INITIAL STATE
                // ------------------------------

                if (
                    message.type ===
                    "initial_state"
                ) {

                    if (
                        message.note
                    ) {

                        titleInput.value =
                            message.note.title || "";

                        contentInput.value =
                            message.note.content || "";

                        updateWordCount();
                    }


                    if (
                        Array.isArray(
                            message.users
                        )
                    ) {

                        renderUsers(
                            message.users
                        );
                    }
                }


                // ------------------------------
                // PRESENCE
                // ------------------------------

                if (
                    message.type ===
                    "presence"
                ) {

                    renderUsers(
                        message.users || []
                    );


                    if (
                        message.action ===
                        "joined"
                    ) {

                        showToast(
                            message.username +
                            " joined the room"
                        );
                    }


                    if (
                        message.action ===
                        "left"
                    ) {

                        showToast(
                            message.username +
                            " left the room"
                        );
                    }
                }


                // ------------------------------
                // REAL-TIME NOTE UPDATE
                // ------------------------------

                if (
                    message.type ===
                    "note_updated"
                ) {

                    if (
                        message.note
                    ) {

                        titleInput.value =
                            message.note.title || "";

                        contentInput.value =
                            message.note.content || "";

                        updateWordCount();


                        saveStatus.textContent =
                            "Updated by " +
                            message.note.updated_by;


                        setTimeout(
                            function () {

                                saveStatus.textContent =
                                    "Live";

                            },
                            1500
                        );
                    }
                }


                // ------------------------------
                // SAVED
                // ------------------------------

                if (
                    message.type ===
                    "saved"
                ) {

                    saveStatus.textContent =
                        "Saved";


                    setTimeout(
                        function () {

                            saveStatus.textContent =
                                "Live";

                        },
                        1000
                    );
                }

            };


        // ======================================
        // SOCKET ERROR
        // ======================================

        socket.onerror =
            function (error) {

                console.error(
                    "WEBSOCKET ERROR:",
                    error
                );


                statusText.textContent =
                    "Connection error";


                statusDot.style.background =
                    "#ef4444";


                showToast(
                    "WebSocket connection failed."
                );
            };


        // ======================================
        // SOCKET CLOSE
        // ======================================

        socket.onclose =
            function () {

                console.log(
                    "WEBSOCKET CLOSED"
                );


                statusText.textContent =
                    "Disconnected";


                statusDot.style.background =
                    "#ef4444";


                saveStatus.textContent =
                    "Offline";
            };
    }


    // ==========================================
    // JOIN BUTTON
    // ==========================================

    joinButton.addEventListener(
        "click",
        function (event) {

            event.preventDefault();

            joinRoom();

        }
    );


    // ==========================================
    // REAL-TIME EDITING
    // ==========================================

    let editTimer = null;


    function sendEdit() {

        if (
            !socket ||
            socket.readyState !==
            WebSocket.OPEN
        ) {

            console.log(
                "Socket is not connected."
            );

            return;
        }


        saveStatus.textContent =
            "Saving...";


        clearTimeout(
            editTimer
        );


        editTimer =
            setTimeout(
                function () {

                    const message = {

                        type: "edit",

                        title:
                            titleInput.value,

                        content:
                            contentInput.value

                    };


                    console.log(
                        "SENDING EDIT:",
                        message
                    );


                    socket.send(
                        JSON.stringify(
                            message
                        )
                    );

                },
                150
            );
    }


    // Title editing

    titleInput.addEventListener(
        "input",
        sendEdit
    );


    // Content editing

    contentInput.addEventListener(
        "input",
        function () {

            updateWordCount();

            sendEdit();

        }
    );


    // ==========================================
    // COPY LINK
    // ==========================================

    if (copyButton) {

        copyButton.addEventListener(
            "click",
            async function () {

                const url =
                    window.location.origin +
                    window.location.pathname +
                    "?room=" +
                    encodeURIComponent(roomId);


                try {

                    await navigator.clipboard
                        .writeText(url);


                    showToast(
                        "Room link copied!"
                    );

                } catch (error) {

                    console.error(
                        error
                    );

                    prompt(
                        "Copy this room link:",
                        url
                    );
                }
            }
        );
    }


    // ==========================================
    // INITIALIZE
    // ==========================================

    updateWordCount();


    console.log(
        "Room ID:",
        roomId
    );

    console.log(
        "SyncNote initialized successfully."
    );

});