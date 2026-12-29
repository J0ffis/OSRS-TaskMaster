package com.osrstaskmaster;

import com.google.inject.Provides;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.util.Map;
import javax.inject.Inject;
import lombok.extern.slf4j.Slf4j;
import net.runelite.api.ChatMessageType;
import net.runelite.api.Client;
import net.runelite.api.GameState;
import net.runelite.api.ItemContainer;
import net.runelite.api.events.ChatMessage;
import net.runelite.api.events.GameStateChanged;
import net.runelite.api.events.ItemContainerChanged;
import net.runelite.api.events.StatChanged;
import net.runelite.client.ui.overlay.OverlayManager;
import net.runelite.api.events.GameTick;
import net.runelite.api.events.ScriptPostFired;
import net.runelite.api.events.ScriptPreFired;
import net.runelite.api.events.VarbitChanged;
import net.runelite.api.gameval.InventoryID;
import net.runelite.api.gameval.VarPlayerID;
import net.runelite.api.gameval.VarbitID;
import net.runelite.client.callback.ClientThread;
import net.runelite.client.config.ConfigManager;
import net.runelite.client.eventbus.Subscribe;
import net.runelite.client.events.ConfigChanged;
import net.runelite.client.events.RuneScapeProfileChanged;
import net.runelite.client.game.ItemManager;
import net.runelite.client.plugins.Plugin;
import net.runelite.client.plugins.PluginDescriptor;
import net.runelite.client.ui.ClientToolbar;
import net.runelite.client.ui.NavigationButton;
import net.runelite.client.util.ImageUtil;
import net.runelite.client.util.Text;

/**
 * Entry point of the OSRS TaskMaster plugin.
 *
 * <p>Builds a snapshot of the player's progress ({@link SnapshotCollector}), adds what can only be
 * seen at certain moments (collection log items, kill counts from chat; kept in
 * {@link ProgressStore}), and hands it to the player: copied to the clipboard, saved to
 * {@code .runelite/plugin-data/osrs-taskmaster/<name>.json} and, only if the player switches on
 * Automatic upload, sent to the upload service (sync/). Never reads inventory or equipment; reads the bank only
 * when it is opened and only after the player opts in to Automatic upload and the bank option (see
 * {@link SupplyTracker}).
 */
@Slf4j
@PluginDescriptor(
	name = "OSRS TaskMaster",
	// Must equal the Plugin Hub entry's file name (plugins/osrs-taskmaster), or the Hub's build fails.
	// The plugin's own folder (getPluginDirectory) is named after it too: .runelite/plugin-data/osrs-taskmaster.
	// legacyDataDirectory: RuneLite moves the folder the oldest versions made in .runelite/ into it. Test
	// versions in between used plugin-data/TaskMaster; that one stays, and new profile files are saved here.
	internalName = "osrs-taskmaster",
	legacyDataDirectory = "osrs-taskmaster",
	description = "Suggests what to grind next from your own progress, on the OSRS TaskMaster website",
	tags = {"goals", "planner", "collection", "combat achievements", "diary", "quests"}
)
public class TaskMasterPlugin extends Plugin
{

	@Inject private Client client;
	@Inject private ClientThread clientThread;
	/** The bank was opened before the login settled: read it once it has. Client thread. */
	private boolean bankPending;
	@Inject private ClientToolbar clientToolbar;
	@Inject private ItemManager itemManager;
	@Inject private SnapshotCollector collector;
	@Inject private ProgressStore store;
	@Inject private ProfileReader reader;
	@Inject private CollectionLog collectionLog;
	@Inject private SlayerRewards slayerRewards;
	@Inject private OverlayManager overlayManager;
	@Inject private CompletionAlerts alerts;
	@Inject private UploadSettings settings;
	@Inject private UploadService upload;
	@Inject private AccountActions accountActions;
	@Inject private ServerFollowUp followUp;
	@Inject private ProfileExport export;
	@Inject private ProfileFiles files;
	@Inject private PanelIcons icons;
	@Inject private CompletionOverlay completionOverlay;
	@Inject private RouteOverlay routeOverlay;
	@Inject private SupplyTracker supplies;
	@Inject private LeagueTrophies leagueTrophies;

	private final SlayerTaskWatch slayerWatch = new SlayerTaskWatch();
	/** Your pace per boss and Slayer task (totals in ProgressStore). */
	private final KillPace pace = new KillPace();
	/**
	 * Kill counts and Slayer kills noted since the store was last saved. Saving writes the whole
	 * store (the collection log pages too), so it waits: at most once a minute, and when leaving
	 * the world or stopping.
	 */
	private boolean storeUnsaved;
	private long storeSavedAt;
	private static final long STORE_SAVE_EVERY_MS = 60_000L;

	private TaskMasterPanel panel;
	private NavigationButton navButton;

	private long loadedAccount = -1;

	@Provides
	TaskMasterConfig provideConfig(ConfigManager configManager)
	{
		return configManager.getConfig(TaskMasterConfig.class);
	}

	@Override
	protected void startUp()
	{
		settings.start();
		try
		{
			files.init(getPluginDirectory());
		}
		catch (IOException ex)
		{
			log.warn("OSRS TaskMaster: could not open the plugin folder; the profile file will not be saved", ex);
		}
		alerts.init(reader::snapshot, upload::session, progress ->
		{
			if (panel != null)
			{
				panel.setProgress(progress);
			}
		});
		panel = new TaskMasterPanel(new TaskMasterPanel.Actions()
		{
			@Override public void copyProfile() { clientThread.invokeLater(export::copyProfile); }
			@Override public void openWebsite() { clientThread.invokeLater(accountActions::openWebsite); }
			@Override public void saveProfileAs() { clientThread.invokeLater(export::saveAs); }
			@Override public void copyShareLink() { clientThread.invokeLater(accountActions::copyShareLink); }
			@Override public void deleteUploaded() { clientThread.invokeLater(accountActions::deleteUploadedData); }
			@Override public void resetLinks() { clientThread.invokeLater(accountActions::resetLinks); }
			@Override public void syncPicks() { clientThread.invokeLater(upload::syncPicks); }
			@Override public boolean manualSync() { return settings.manualSyncAllowed(); }
			@Override public void routeChanged(Picks picks, LiveProgress live) { routeOverlay.update(picks, live); }
			@Override public void openPick(String pickId) { clientThread.invokeLater(() -> accountActions.openWebsiteOn(pickId)); }
			@Override public void makeGoal(Picks.Pick pick) { clientThread.invokeLater(() -> accountActions.makeGoal(pick)); }
		});
		upload.bind(panel);
		accountActions.bind(panel);
		followUp.bind(panel);
		export.bind(panel);
		// Item icons load in the background and appear in the label when ready (safe from any thread).
		panel.setIconSources(icons::skillIcon, (itemId, label) -> itemManager.getImage(itemId).addTo(label), icons::sprite);
		icons.load(panel::iconsChanged);
		accountActions.showUploadMode();
		navButton = NavigationButton.builder()
			.tooltip("OSRS TaskMaster")
			.icon(icon())
			.priority(9)
			.panel(panel)
			.build();
		clientToolbar.addNavigation(navButton);
		overlayManager.add(completionOverlay);
		overlayManager.add(routeOverlay);
		if (client.getGameState() == GameState.LOGGED_IN)
		{
			clientThread.invokeLater(this::onLogin);
		}
	}

	@Override
	protected void shutDown()
	{
		clientToolbar.removeNavigation(navButton);
		overlayManager.remove(completionOverlay);
		overlayManager.remove(routeOverlay);
		savePace();
		pace.pause();
		resetCompletions();
		loadedAccount = -1;
		reader.settle.reset();
		upload.stop();
		collectionLog.reset();
	}

	@Subscribe
	public void onGameStateChanged(GameStateChanged e)
	{
		switch (e.getGameState())
		{
			case LOGGED_IN:
				onLogin();
				break;
			case HOPPING:
			case LOGGING_IN:
			case LOGIN_SCREEN:
			case CONNECTION_LOST:
				// Leaving the world: send what changed since the last update, from the copy kept
				// while playing. Then the varbits are cleared and sent again, so a Slayer count
				// coming back isn't a task, and nothing is read until the next login settles.
				upload.flushPending();
				slayerWatch.pause();
				// Time away from the world isn't killing time; the pace timed so far is kept.
				pace.pause();
				savePace();
				reader.settle.gameState(e.getGameState());
				break;
			default:
				break;
		}
	}

	/** Whatever was noted since the last save: save it now. Client thread. */
	private void savePace()
	{
		if (storeUnsaved)
		{
			storeUnsaved = false;
			storeSavedAt = System.currentTimeMillis();
			store.save();
		}
	}

	/** LOGGED_IN: a login, the end of a hop, or just a loading screen inside the game. */
	private void onLogin()
	{
		long account = client.getAccountHash();
		if (account != loadedAccount)
		{
			loadedAccount = account;
			store.load();
			resetCompletions();
			upload.newAccount();
		}
		// A real login or hop waits for the varbits; a loading screen changes nothing.
		reader.settle.gameState(GameState.LOGGED_IN);
	}

	@Subscribe
	public void onGameTick(GameTick t)
	{
		followUp.tick();
		if (leagueTrophies.tick(client))
		{
			upload.changed(); // a trophy the saved list didn't have: goes out with the next update
		}
		if (storeUnsaved && System.currentTimeMillis() - storeSavedAt >= STORE_SAVE_EVERY_MS)
		{
			savePace();
		}
		if (reader.settle.tick())
		{
			onSettled();
			return;
		}
		// Nothing below may read progress before the login's varbits are in: quests, diaries and
		// combat achievements would read as not done (and be uploaded, or announced later).
		if (!reader.settle.settled())
		{
			return;
		}
		if (slayerRewards.read())
		{
			upload.changed();
		}
		alerts.tick();
		// A collection log page whose kill counts weren't drawn yet when it was read: once more.
		if (collectionLog.retryKillCounts())
		{
			upload.changedRoutine();
		}
		upload.tick();
	}

	/** The login's varbits are in: from now on profiles can be taken. */
	private void onSettled()
	{
		// From now on a higher task count is a finished task.
		baselineSlayer();
		// The bank came in before the login settled (the potion storage's varbits weren't in yet): read it now.
		if (bankPending)
		{
			bankPending = false;
			ItemContainer bank = client.getItemContainer(InventoryID.BANK);
			if (bank != null && supplies.onContainer(InventoryID.BANK, bank))
			{
				upload.changedRoutine();
			}
		}
		upload.onSettled();
	}

	// Inventory and equipment are never read. The bank is read only when it is opened, and only once the
	// player has switched on "Include certain bank data within uploads" and Automatic upload: then only
	// the counts of the named supply items (SupplyItems) are kept. See SupplyTracker.

	@Subscribe
	public void onItemContainerChanged(ItemContainerChanged e)
	{
		if (e.getContainerId() != InventoryID.BANK)
		{
			return;
		}
		// Only whether the bank counts are on and the login has settled: nothing from the bank itself.
		log.debug("OSRS TaskMaster: bank container changed (settled={}, bank counts on={})", reader.settle.settled(), supplies.active());
		if (!reader.settle.settled())
		{
			// Too early (the login's varbits, which hold the potion storage, are still coming in):
			// read the bank as soon as the login settles instead of losing this visit.
			bankPending = true;
			return;
		}
		if (supplies.onContainer(e.getContainerId(), e.getItemContainer()))
		{
			upload.changedRoutine();
		}
	}

	// ---- Collection log -----------------------------------------------------------------

	@Subscribe
	public void onScriptPreFired(ScriptPreFired e)
	{
		if (collectionLog.onItemScript(e))
		{
			upload.changed();
		}
	}

	@Subscribe
	public void onScriptPostFired(ScriptPostFired e)
	{
		if (e.getScriptId() == CollectionLog.SCRIPT_CLOG_DRAW_LIST)
		{
			// Read the page that is now on screen.
			clientThread.invokeLater(() ->
			{
				if (collectionLog.readPage())
				{
					upload.changed();
				}
			});
		}
	}


	// ---- Kill counts --------------------------------------------------------------------

	@Subscribe
	public void onChatMessage(ChatMessage e)
	{
		if (e.getType() != ChatMessageType.GAMEMESSAGE && e.getType() != ChatMessageType.SPAM)
		{
			return;
		}
		String msg = Text.removeTags(e.getMessage());
		if (CompletionAlerts.isOwnChatLine(msg))
		{
			return; // "TaskMaster: Suggestion completed: … collection log" would start another check
		}
		// A quest, diary, combat task, level or collection log slot just finished: an important change.
		if (alerts.onGameMessage(msg))
		{
			upload.changed();
		}
		Map.Entry<String, Integer> kc = ClogKillCounts.parseChat(msg);
		if (kc != null)
		{
			// The chat message is always the latest count; merge only keeps one entry per boss
			// whatever the capitalisation (a collection log page may have added it first).
			ClogKillCounts.merge(store.killCounts, kc.getKey(), kc.getValue());
			// A chat message comes as the kill happens, so it times your pace too.
			pace.killCount(store.bossPace, kc.getKey(), kc.getValue(), System.currentTimeMillis());
			storeUnsaved = true;
			upload.changedRoutine(); // kill counts tick all day: they wait for the longer gap
		}
		else if (msg.startsWith("New item added to your collection log:"))
		{
			upload.changed();
		}
	}

	// ---- Slayer task ----------------------------------------------------------------------

	@Subscribe
	public void onVarbitChanged(VarbitChanged e)
	{
		// New task, a kill on the current one, or a task stored/swapped: the throttle in
		// onGameTick keeps this from syncing on every kill. While a login settles these are the
		// game sending the varps again, not progress (so a hop doesn't cause an upload).
		int varp = e.getVarpId();
		boolean slayerVarp = varp == VarPlayerID.SLAYER_COUNT || varp == VarPlayerID.SLAYER_TARGET;
		if (reader.settle.settled() && (slayerVarp || varp == VarPlayerID.SLAYER_AREA || varp == VarPlayerID.SLAYER_STORED_VARP))
		{
			upload.changedRoutine(); // a finished task is important: announceSlayerTask
		}
		if (reader.settle.settled() && slayerVarp)
		{
			noteSlayerTask();
		}
		// A kill on the task (the count going down) times your pace on it.
		if (reader.settle.settled() && varp == VarPlayerID.SLAYER_COUNT
			&& pace.slayerCount(store.slayerPace, collector.currentSlayerTaskName(), e.getValue(), System.currentTimeMillis()))
		{
			storeUnsaved = true;
		}
		int varbit = e.getVarbitId();
		if (varbit == VarbitID.SLAYER_TASKS_COMPLETED || varbit == VarbitID.SLAYER_WILDERNESS_TASKS_COMPLETED)
		{
			SlayerTaskWatch.Done done = slayerWatch.streakChanged(varbit == VarbitID.SLAYER_WILDERNESS_TASKS_COMPLETED, e.getValue());
			if (done != null)
			{
				announceSlayerTask(done);
			}
		}
	}

	/** The varbits are in: from now on a count one higher is a finished task. */
	private void baselineSlayer()
	{
		slayerWatch.baseline(client.getVarbitValue(VarbitID.SLAYER_TASKS_COMPLETED),
			client.getVarbitValue(VarbitID.SLAYER_WILDERNESS_TASKS_COMPLETED));
		noteSlayerTask();
	}

	/** Remember the task while it's being done: by the time it counts as finished, it's gone. */
	private void noteSlayerTask()
	{
		if (client.getVarpValue(VarPlayerID.SLAYER_COUNT) > 0)
		{
			slayerWatch.taskSeen(collector.currentSlayerTaskName(), collector.currentSlayerTaskSize());
		}
	}

	/** "Abyssal demons task completed!" above the player, and a chat line. Needs no upload. */
	private void announceSlayerTask(SlayerTaskWatch.Done done)
	{
		// Counted for the website's "Last 8 hours" line, whatever the alert settings.
		store.slayerTaskDone(done.task, done.size, System.currentTimeMillis());
		store.save();
		upload.changed();
		alerts.slayerTaskDone(done);
	}


	// ---- Completion alerts (see CompletionAlerts) ---------------------------------------------

	@Subscribe
	public void onStatChanged(StatChanged e)
	{
		// A level-up changes what the website would suggest: it goes out at the normal pace, not the routine one.
		if (alerts.onStatChanged(e))
		{
			upload.changed();
		}
	}

	/** A different account, or the plugin stopping: no goal, alert or Slayer task carries over. */
	private void resetCompletions()
	{
		alerts.reset();
		slayerWatch.reset();
	}


	/** Another account logged in: its own upload key decides whether Delete my uploaded data shows. */
	@Subscribe
	public void onRuneScapeProfileChanged(RuneScapeProfileChanged e)
	{
		accountActions.showUploadMode();
		clientThread.invokeLater(followUp::now); // what this account's switch-off or link reset still has to tell the server
	}

	@Subscribe
	public void onConfigChanged(ConfigChanged e)
	{
		if (!TaskMasterConfig.GROUP.equals(e.getGroup()))
		{
			return;
		}
		if ("autoUpload".equals(e.getKey()) || "publicProfile".equals(e.getKey()) || "includeBankData".equals(e.getKey())
			|| "leagueXpMultiplier".equals(e.getKey()) || "hiscore".equals(e.getKey()))
		{
			if ("autoUpload".equals(e.getKey()))
			{
				// Switching it in settings during a test run: the tester's choice wins from now on.
				settings.endTestUpload();
			}
			accountActions.showUploadMode();
			// Either bank option switched off: forget the counts, and upload now (if on) so the server copy goes too.
			if (!supplies.active())
			{
				supplies.clear();
			}
			// Upload straight away (or once logged in) so the website reflects the change.
			if (settings.autoUpload())
			{
				clientThread.invokeLater(upload::settingsChanged);
			}
			else if ("autoUpload".equals(e.getKey()) || "hiscore".equals(e.getKey()))
			{
				if ("autoUpload".equals(e.getKey()))
				{
					// Goal and suggestion alerts come with the uploaded list: switched off, they stop.
					clientThread.invokeLater(upload::forgetUploadedState);
				}
				// The server only hears about settings with an upload, and there are none now: tell it.
				clientThread.invokeLater(followUp::now);
			}
			if ("publicProfile".equals(e.getKey()))
			{
				accountActions.offerReset();
			}
		}
	}

	/** Sidebar icon: the task scroll, 16x16 (same design as icon.png and the website's icon.svg). */
	private static BufferedImage icon()
	{
		return ImageUtil.loadImageResource(TaskMasterPlugin.class, "panel_icon.png");
	}
}
