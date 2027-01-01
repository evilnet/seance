import {t} from "../i18n/core";
import {store} from "../store";
import socket from "../socket";

// The bus-level error. Dialling has no listener here: the chat header and the
// sidebar show it per network, off `network.status.connecting`.
socket.on("error", function (data) {
	const message = String(data?.message || data);

	store.commit("isConnected", false);
	store.commit("currentUserVisibleError", t("connection.error", {message}));
});
