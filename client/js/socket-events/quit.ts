import socket from "../socket";
import {switchToChannel, navigate} from "../router";
import {store} from "../store";
import {forgetImagesOf} from "../helpers/imageCache";

socket.on("quit", async function (data) {
	// If we're in a channel, and it's on the network that is being removed,
	// then open another channel window
	const isCurrentNetworkBeingRemoved =
		store.state.activeChannel && store.state.activeChannel.network.uuid === data.network;

	for (const channel of store.state.networks.find((n) => n.uuid === data.network)?.channels ??
		[]) {
		forgetImagesOf(channel.messages);
	}

	store.commit("removeNetwork", data.network);

	if (!isCurrentNetworkBeingRemoved) {
		return;
	}

	if (store.state.networks.length > 0) {
		switchToChannel(store.state.networks[0].channels[0]);
	} else {
		await navigate("Connect");
	}
});
