package com.osrstaskmaster;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.inject.Provides;
import java.awt.image.BufferedImage;
import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import javax.swing.SwingUtilities;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.inject.Inject;
import javax.inject.Named;
import lombok.extern.slf4j.Slf4j;
import net.runelite.api.ChatMessageType;
import net.runelite.api.Client;
import net.runelite.api.EnumComposition;
import net.runelite.api.StructComposition;
import net.runelite.api.GameState;
import net.runelite.api.ItemComposition;
import net.runelite.api.events.ChatMessage;
import net.runelite.api.events.GameStateChanged;
import net.runelite.api.events.StatChanged;
import net.runelite.client.chat.ChatColorType;
import net.runelite.client.chat.ChatMessageBuilder;
import net.runelite.client.chat.ChatMessageManager;
import net.runelite.client.chat.QueuedMessage;
import net.runelite.client.ui.overlay.OverlayManager;
import net.runelite.api.events.GameTick;
import net.runelite.api.events.ScriptPostFired;
import net.runelite.api.events.ScriptPreFired;
import net.runelite.api.events.VarbitChanged;
import net.runelite.api.gameval.InterfaceID;
import net.runelite.api.gameval.VarPlayerID;
import net.runelite.api.gameval.VarbitID;
import net.runelite.api.widgets.Widget;
import net.runelite.client.callback.ClientThread;
import net.runelite.client.config.ConfigManager;
import net.runelite.client.eventbus.Subscribe;
import net.runelite.client.events.ConfigChanged;
import net.runelite.client.events.RuneScapeProfileChanged;
import net.runelite.client.game.ItemManager;
import net.runelite.client.game.SkillIconManager;
import net.runelite.client.game.SpriteManager;
import net.runelite.api.Skill;
import net.runelite.client.plugins.Plugin;
import net.runelite.client.plugins.PluginDescriptor;
import net.runelite.client.ui.ClientToolbar;
import net.runelite.client.ui.NavigationButton;
import net.runelite.client.RuneLite;
import net.runelite.client.util.ImageUtil;
import net.runelite.client.util.LinkBrowser;
import net.runelite.client.util.Text;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;

/**
 * Entry point of the OSRS TaskMaster plugin.
 *
 * <p>Builds a snapshot of the player's progress ({@link SnapshotCollector}), adds what can only be
 * seen at certain moments (collection log items, kill counts from chat; kept in
 * {@link ProgressStore}), and hands it to the player: copied to the clipboard, saved to
 * {@code .runelite/osrs-taskmaster/<name>.json} and, only if the player switches on Automatic
 * upload, sent to the upload service (sync/). Never reads the bank, inventory or equipment.
 */
@Slf4j
@PluginDescriptor(
	name = "OSRS TaskMaster",
	description = "Suggests what to grind next from your own progress, on the OSRS TaskMaster website",
	tags = {"goals", "planner", "collection", "combat achievements", "diary", "quests"}
)
public class TaskMasterPlugin extends Plugin
{
	private static final MediaType JSON = MediaType.parse("application/json; charset=utf-8");
	/** Fired once per obtained item when the collection log search is opened: args = [_, itemId, quantity]. */
	private static final int SCRIPT_CLOG_ITEM = 4100;
	/** Fired when a collection log page draws its item grid. */
	private static final int SCRIPT_CLOG_DRAW_LIST = 2731;
	private static final String[] CLOG_TABS = {"Bosses", "Raids", "Clues", "Minigames", "Other"};
	// Collection log layout in the game cache: tabs enum -> tab struct -> pages enum -> page struct -> items enum.
	private static final int CLOG_TABS_ENUM = 2102;
	private static final int PARAM_CLOG_TAB_PAGES = 683;
	private static final int PARAM_CLOG_PAGE_NAME = 689;
	private static final int PARAM_CLOG_PAGE_ITEMS = 690;

	@Inject private Client client;
	@Inject private ClientThread clientThread;
	@Inject private ClientToolbar clientToolbar;
	@Inject private ItemManager itemManager;
	@Inject private SkillIconManager skillIconManager;
	@Inject private SpriteManager spriteManager;
	@Inject private OkHttpClient httpClient;
	@Inject private Gson gson;
	@Inject private TaskMasterConfig config;
	@Inject private SnapshotCollector collector;
	@Inject private ProgressStore store;
	@Inject private ScheduledExecutorService executor;
	@Inject private OverlayManager overlayManager;
	@Inject private ChatMessageManager chatMessageManager;
	@Inject private CompletionOverlay completionOverlay;

	/** Game messages after which something may be finished: quests, diaries, CAs, log slots. */
	private static final Pattern MAYBE_DONE = Pattern.compile(
		"(?i)congratulations|well done|collection log");
	private final CompletionTracker completions = new CompletionTracker();
	private final SlayerTaskWatch slayerWatch = new SlayerTaskWatch();
	/** Your pace per boss and Slayer task (totals in ProgressStore). */
	private final KillPace pace = new KillPace();
	/** Slayer kills timed since the store was last saved: saved when leaving the world, not per kill. */
	private boolean paceUnsaved;
	private final Map<Skill, Integer> lastLevels = new java.util.EnumMap<>(Skill.class);
	private int ticksUntilCompletionCheck = -1;

	private TaskMasterPanel panel;
	private NavigationButton navButton;

	private long loadedAccount = -1;
	/** Whether the login's varbits are in: no profile is taken before that (see LoginSettle). */
	private final LoginSettle settle = new LoginSettle();
	/** A new account's first profile goes out as soon as its login has settled. */
	private boolean firstSyncPending;
	private boolean dirty;
	/**
	 * While something has changed since the last update: a recent copy of the profile, taken at
	 * most once a minute, which logging out or hopping sends (the game can't be read by then).
	 */
	private Pending pending;
	private long pendingAt;
	private static final long PENDING_EVERY_MS = 60_000L;
	/** An upload the server asked to send again shortly (it came too soon after the last one). */
	private volatile Upload retry;
	private boolean retryScheduled;
	private long lastSyncAt;
	private volatile boolean inFlight;
	/** The website saves a new list whenever it's open; the panel asks for it this often too. */
	private static final long PICKS_REFRESH_MS = 5 * 60_000L;
	private long lastPicksFetchAt;
	/** The latest profile and goals, as the panel and the completion alerts judge them. Client thread. */
	private LiveProgress live = LiveProgress.NONE;

	// Set by "Test Auto-Upload.bat" for that run of RuneLite only (see build.gradle's run task): the
	// local test service and website, with Automatic upload on, without changing saved settings, so
	// Start TaskMaster.bat and a normal RuneLite never upload to the test service, or the test to
	// the live one. Only read in developer mode (gradlew run passes --developer-mode), so a normal
	// RuneLite never takes an upload address from outside its settings.
	@Inject @Named("developerMode") private boolean developerMode;
	private String launchUploadServer = "";
	private String launchWebsite = "";
	/** On for a test run until the tester switches Automatic upload off or deletes their data. */
	private volatile boolean launchUpload;
	/**
	 * Bumped when the plugin stops: replies to requests sent before then are ignored where they
	 * would only refresh the panel or the alerts (key and setting changes still apply).
	 */
	private volatile int session;
	/** A link reset or a delete is on its way: the current id is about to stop working. */
	private volatile boolean linksChanging;

	@Provides
	TaskMasterConfig provideConfig(ConfigManager configManager)
	{
		return configManager.getConfig(TaskMasterConfig.class);
	}

	@Inject private ConfigManager configManager;

	@Override
	protected void startUp()
	{
		launchUploadServer = developerMode ? System.getProperty("osrstaskmaster.uploadServer", "").trim() : "";
		launchWebsite = developerMode ? System.getProperty("osrstaskmaster.website", "").trim() : "";
		launchUpload = !launchUploadServer.isEmpty();
		panel = new TaskMasterPanel(new TaskMasterPanel.Actions()
		{
			@Override public void copyProfile() { clientThread.invokeLater(TaskMasterPlugin.this::copyProfile); }
			@Override public void openWebsite() { clientThread.invokeLater(TaskMasterPlugin.this::openWebsite); }
			@Override public void openFolder() { openExportFolder(); }
			@Override public void copyShareLink() { clientThread.invokeLater(TaskMasterPlugin.this::copyShareLink); }
			@Override public void deleteUploaded() { clientThread.invokeLater(TaskMasterPlugin.this::deleteUploadedData); }
			@Override public void resetLinks() { clientThread.invokeLater(TaskMasterPlugin.this::resetLinks); }
			@Override public void syncPicks() { clientThread.invokeLater(TaskMasterPlugin.this::syncPicks); }
			@Override public void openPick(String pickId) { clientThread.invokeLater(() -> openWebsiteOn(pickId)); }
			@Override public void makeGoal(Picks.Pick pick) { clientThread.invokeLater(() -> TaskMasterPlugin.this.makeGoal(pick)); }
		});
		// Item icons load in the background and appear in the label when ready (safe from any thread).
		panel.setIconSources(this::skillIcon, (itemId, label) -> itemManager.getImage(itemId).addTo(label), gameSprites::get);
		loadGameSprites();
		showUploadMode();
		navButton = NavigationButton.builder()
			.tooltip("OSRS TaskMaster")
			.icon(icon())
			.priority(9)
			.panel(panel)
			.build();
		clientToolbar.addNavigation(navButton);
		overlayManager.add(completionOverlay);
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
		session++;
		savePace();
		pace.pause();
		resetCompletions();
		loadedAccount = -1;
		settle.reset();
		firstSyncPending = false;
		pending = null;
		retry = null;
		retryScheduled = false;
		dirty = false;
		clogRetryTitle = null;
		// inFlight stays: a request still on its way clears it when its reply comes, and until
		// then nothing may start another (a delete must not race an upload).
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
				flushPending();
				slayerWatch.pause();
				// Time away from the world isn't killing time; the pace timed so far is kept.
				pace.pause();
				savePace();
				settle.gameState(e.getGameState());
				break;
			default:
				break;
		}
	}

	/** Slayer kills timed since the last save: save them now. Client thread. */
	private void savePace()
	{
		if (paceUnsaved)
		{
			paceUnsaved = false;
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
			pending = null;
			firstSyncPending = true;
		}
		// A real login or hop waits for the varbits; a loading screen changes nothing.
		settle.gameState(GameState.LOGGED_IN);
	}

	@Subscribe
	public void onGameTick(GameTick t)
	{
		if (settle.tick())
		{
			onSettled();
			return;
		}
		// Nothing below may read progress before the login's varbits are in: quests, diaries and
		// combat achievements would read as not done (and be uploaded, or announced later).
		if (!settle.settled())
		{
			return;
		}
		readSlayerRewards();
		if (ticksUntilCompletionCheck > 0 && --ticksUntilCompletionCheck == 0)
		{
			checkCompletions();
		}
		// A collection log page whose kill counts weren't drawn yet when it was read: once more.
		if (clogRetryTitle != null)
		{
			String title = clogRetryTitle;
			clogRetryTitle = null;
			if (title.equals(clogTitle()) && readClogKillCounts(title) > 0)
			{
				store.save();
				dirty = true;
			}
		}
		long now = System.currentTimeMillis();
		long minGap = config.minMinutesBetweenSyncs() * 60_000L;
		if (dirty && config.autoSync() && now - lastSyncAt >= minGap)
		{
			sync(false);
		}
		// A list the website saved since the last upload (it was opened, or redrew its cards)
		// would otherwise wait for the next upload or a Sync click.
		else if (!inFlight && autoUpload() && now - lastPicksFetchAt >= PICKS_REFRESH_MS)
		{
			fetchPicks();
		}
		if (dirty && config.autoSync() && now - pendingAt >= PENDING_EVERY_MS)
		{
			keepPending();
		}
	}

	/** The login's varbits are in: from now on profiles can be taken. */
	private void onSettled()
	{
		// From now on a higher task count is a finished task.
		baselineSlayer();
		// After a hop or a reconnect nothing has changed, so only a new account's login sends one.
		if (firstSyncPending)
		{
			firstSyncPending = false;
			if (config.autoSync())
			{
				sync(false);
			}
			if (autoUpload())
			{
				fetchPicks();
			}
		}
	}

	/** What the panel says when a profile can't be taken yet. */
	private String notReadyText()
	{
		return client.getGameState() == GameState.LOGGED_IN
			? "Still loading your progress. Try again in a few seconds."
			: "Log in first.";
	}

	// Bank, inventory and equipment are deliberately never read: no wealth data leaves the client.

	// ---- Collection log -----------------------------------------------------------------

	@Subscribe
	public void onScriptPreFired(ScriptPreFired e)
	{
		if (e.getScriptId() != SCRIPT_CLOG_ITEM || e.getScriptEvent() == null)
		{
			return;
		}
		Object[] args = e.getScriptEvent().getArguments();
		if (args == null || args.length < 3 || !(args[1] instanceof Integer) || !(args[2] instanceof Integer))
		{
			return;
		}
		int itemId = (Integer) args[1];
		int qty = (Integer) args[2];
		if (itemId > 0 && qty > 0)
		{
			store.clogItems.put(itemId, qty);
			dirty = true;
		}
	}

	@Subscribe
	public void onScriptPostFired(ScriptPostFired e)
	{
		if (e.getScriptId() != SCRIPT_CLOG_DRAW_LIST)
		{
			return;
		}
		// Read the page that is now on screen.
		clientThread.invokeLater(this::readClogPage);
	}

	/** The page whose kill counts to read again next tick, if they weren't drawn yet. */
	private String clogRetryTitle;

	/** The open page's title: the header's title text, or the header container's first line. */
	private String clogTitle()
	{
		for (int id : new int[]{InterfaceID.Collection.HEADER_TEXT, InterfaceID.Collection.HEADER})
		{
			Widget w = client.getWidget(id);
			if (w == null)
			{
				continue;
			}
			String t = w.getText();
			Widget[] kids = w.getDynamicChildren();
			if ((t == null || Text.removeTags(t).trim().isEmpty()) && kids != null && kids.length > 0)
			{
				t = kids[0].getText();
			}
			t = t == null ? "" : Text.removeTags(t).replace(' ', ' ').trim();
			if (!t.isEmpty())
			{
				return t;
			}
		}
		return "";
	}

	private void readClogPage()
	{
		String title = clogTitle();
		if (title.isEmpty())
		{
			log.info("OSRS TaskMaster: a collection log page was drawn, but its title wasn't found");
			return;
		}
		// Kill counts first: they don't depend on reading the item tiles below.
		boolean found = readClogKillCounts(title) > 0;
		// The header may be filled in after the item list: try once more next tick.
		clogRetryTitle = found ? null : title;
		Widget[] items = null;
		for (int id : new int[]{InterfaceID.Collection.ITEMS, InterfaceID.Collection.ITEMS_CONTENTS})
		{
			Widget w = client.getWidget(id);
			Widget[] kids = w == null ? null : w.getDynamicChildren();
			if (kids != null && kids.length > 0)
			{
				items = kids;
				break;
			}
		}
		if (items == null)
		{
			if (found)
			{
				store.save();
				dirty = true;
			}
			return;
		}
		int tabIdx = client.getVarbitValue(VarbitID.COLLECTION_LAST_TAB);
		ProgressStore.Page page = new ProgressStore.Page();
		page.tab = tabIdx >= 0 && tabIdx < CLOG_TABS.length ? CLOG_TABS[tabIdx] : "Unknown";
		for (Widget w : items)
		{
			int id = w.getItemId();
			if (id <= 0)
			{
				continue;
			}
			page.items.add(id);
			boolean obtained = w.getOpacity() == 0;
			if (obtained)
			{
				store.clogItems.put(id, Math.max(1, w.getItemQuantity()));
			}
			else
			{
				store.clogItems.putIfAbsent(id, 0);
			}
		}
		store.clogPages.put(title, page);
		store.save();
		dirty = true;
	}

	/**
	 * The page header's kill count lines ("Zulrah kills: 87"), so bosses killed before the plugin
	 * was installed get a count without waiting for the next kill message. The lines are children
	 * of the header container (Collection.HEADER: title, "Obtained: x/y", then the counts), not of
	 * its title text (HEADER_TEXT), so both are read, with every kind of child.
	 */
	private int readClogKillCounts(String title)
	{
		List<String> texts = new ArrayList<>();
		for (int id : new int[]{InterfaceID.Collection.HEADER, InterfaceID.Collection.HEADER_TEXT})
		{
			collectAllTexts(client.getWidget(id), texts, 3);
		}
		List<Map.Entry<String, Integer>> found = ClogKillCounts.parseAll(texts, title);
		List<Map.Entry<String, Integer>> changed = new ArrayList<>();
		for (Map.Entry<String, Integer> kc : found)
		{
			if (ClogKillCounts.merge(store.killCounts, kc.getKey(), kc.getValue()))
			{
				changed.add(kc);
			}
		}
		// The game draws a page several times: log only counts that changed. A page with none at all
		// (most non-boss pages) logs its header texts at debug level, for diagnosing new layouts.
		if (!changed.isEmpty())
		{
			log.info("OSRS TaskMaster: kill counts from the '{}' collection log page: {}", title, changed);
		}
		else if (found.isEmpty() && log.isDebugEnabled())
		{
			List<String> shown = new ArrayList<>();
			for (String t : texts)
			{
				if (t != null && !t.trim().isEmpty())
				{
					shown.add(Text.removeTags(t).replace(' ', ' ').trim());
				}
			}
			log.debug("OSRS TaskMaster: no kill counts in the '{}' collection log header {}", title, shown);
		}
		return found.size();
	}

	/**
	 * Every text under a widget, as the game has it (tags and all, hidden widgets too, nulls
	 * included): its own and its children's of every kind (dynamic, static, nested), down to
	 * `levels` more levels. For the collection log header, whose layout varies by page.
	 * (Compare {@link #collectShownTexts}.)
	 */
	private static void collectAllTexts(Widget w, List<String> out, int levels)
	{
		if (w == null || levels < 0)
		{
			return;
		}
		out.add(w.getText());
		for (Widget[] kids : new Widget[][]{w.getDynamicChildren(), w.getStaticChildren(), w.getNestedChildren()})
		{
			if (kids != null)
			{
				for (Widget k : kids)
				{
					collectAllTexts(k, out, levels - 1);
				}
			}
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
		if (isOwnChatLine(msg))
		{
			return; // "TaskMaster: Suggestion completed: … collection log" would start another check
		}
		if (MAYBE_DONE.matcher(msg).find())
		{
			scheduleCompletionCheck();
		}
		Map.Entry<String, Integer> kc = ClogKillCounts.parseChat(msg);
		if (kc != null)
		{
			// The chat message is always the latest count; merge only keeps one entry per boss
			// whatever the capitalisation (a collection log page may have added it first).
			ClogKillCounts.merge(store.killCounts, kc.getKey(), kc.getValue());
			// A chat message comes as the kill happens, so it times your pace too.
			pace.killCount(store.bossPace, kc.getKey(), kc.getValue(), System.currentTimeMillis());
			paceUnsaved = false;
			store.save();
			dirty = true;
		}
		else if (msg.startsWith("New item added to your collection log:"))
		{
			dirty = true;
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
		if (settle.settled() && (slayerVarp || varp == VarPlayerID.SLAYER_AREA || varp == VarPlayerID.SLAYER_STORED_VARP))
		{
			dirty = true;
		}
		if (settle.settled() && slayerVarp)
		{
			noteSlayerTask();
		}
		// A kill on the task (the count going down) times your pace on it.
		if (settle.settled() && varp == VarPlayerID.SLAYER_COUNT
			&& pace.slayerCount(store.slayerPace, collector.currentSlayerTaskName(), e.getValue(), System.currentTimeMillis()))
		{
			paceUnsaved = true;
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
		dirty = true;
		if (config.completionChat())
		{
			chatLine("Slayer task completed: " + done.chatText());
		}
		if (config.completionPopup())
		{
			completionOverlay.show(done.popupLabel(), CompletionOverlay.SLAYER_COLOR);
		}
	}

	private static final Pattern ASSIGNMENT = Pattern.compile("(\\d[\\d,]*)\\s*x\\s+(.+)");
	private List<String> lastRewardTexts;

	/**
	 * The stored task's creature and amount never reach the client as varps; the game only shows
	 * them on the Tasks tab of the Slayer rewards interface. While it's open, remember them.
	 */
	private void readSlayerRewards()
	{
		if (client.getWidget(InterfaceID.SLAYER_REWARDS, 0) == null)
		{
			return;
		}
		java.util.Set<String> seen = new java.util.LinkedHashSet<>();
		for (int c = 0; c < 256; c++)
		{
			collectShownTexts(client.getWidget(InterfaceID.SLAYER_REWARDS, c), seen, 0);
		}
		List<String> texts = new ArrayList<>(seen);
		if (texts.equals(lastRewardTexts))
		{
			return;
		}
		lastRewardTexts = texts;

		int storedVarp = client.getVarpValue(VarPlayerID.SLAYER_STORED_VARP);
		if (storedVarp == 0)
		{
			return;
		}
		// The Tasks tab lists assignments as "37 x Rockslugs", the current one first and the stored
		// one after it, with no label telling them apart. Drop the line matching the current task.
		// Skip the current task's line by its creature name: the kill count can be out of step with
		// the screen for a moment, which once let the current task be saved as the stored one.
		String current = collector.currentSlayerTaskName();
		for (String text : texts)
		{
			Matcher m = ASSIGNMENT.matcher(text);
			if (!m.matches())
			{
				continue;
			}
			int amount = Integer.parseInt(m.group(1).replace(",", ""));
			if (current == null ? client.getVarpValue(VarPlayerID.SLAYER_COUNT) > 0 : m.group(2).trim().equalsIgnoreCase(current))
			{
				// Current task (or one we can't tell apart from it yet): not the stored one.
				continue;
			}
			ProgressStore.StoredTask st = new ProgressStore.StoredTask();
			st.name = m.group(2).trim();
			st.amount = amount;
			st.varp = storedVarp;
			store.storedSlayer = st;
			store.save();
			dirty = true;
			log.info("OSRS TaskMaster: stored Slayer task is {} x {}", st.amount, st.name);
			return;
		}
	}

	/**
	 * The texts a player can see under a widget, cleaned up (tags removed, plain spaces, no empty
	 * ones, each once): its own and its dynamic and nested children's, skipping hidden widgets, at
	 * most 6 levels below where {@code depth} starts. For the Slayer rewards Tasks tab.
	 * (Compare {@link #collectAllTexts}.)
	 */
	private static void collectShownTexts(Widget w, java.util.Set<String> out, int depth)
	{
		if (w == null || w.isHidden() || depth > 6)
		{
			return;
		}
		String t = w.getText();
		if (t != null)
		{
			// The game draws many spaces as non-breaking ones.
			t = Text.removeTags(t.replace("<br>", " ")).replace(' ', ' ').trim();
			if (!t.isEmpty())
			{
				out.add(t);
			}
		}
		for (Widget[] kids : new Widget[][]{w.getDynamicChildren(), w.getNestedChildren()})
		{
			if (kids != null)
			{
				for (Widget k : kids)
				{
					collectShownTexts(k, out, depth + 1);
				}
			}
		}
	}

	// ---- Profile export ------------------------------------------------------------------

	/**
	 * The profile, or null when it can't be read: not logged in, or the login's varbits aren't all
	 * in yet (see LoginSettle). Must run on the client thread.
	 */
	private Map<String, Object> snapshot()
	{
		if (client.getGameState() != GameState.LOGGED_IN || client.getLocalPlayer() == null || !settle.settled())
		{
			return null;
		}
		long started = System.nanoTime();
		Map<String, Object> snapshot = collector.collect();
		snapshot.put("collectionLog", collectionLog());
		// A copy, because the profile becomes JSON off the client thread while chat messages keep
		// changing the store's map. Everything else in the profile is built fresh for it.
		snapshot.put("killCounts", new LinkedHashMap<>(store.killCounts));
		if (log.isDebugEnabled())
		{
			log.debug("OSRS TaskMaster: profile read in {} ms", (System.nanoTime() - started) / 1_000_000);
		}
		return snapshot;
	}

	private File exportDir()
	{
		return new File(RuneLite.RUNELITE_DIR, "osrs-taskmaster");
	}

	/** The player's name in a profile (null if it has none). */
	private static String nameOf(Map<String, Object> snap)
	{
		Object player = snap.get("player");
		Object name = player instanceof Map ? ((Map<?, ?>) player).get("name") : null;
		return name instanceof String ? (String) name : null;
	}

	/**
	 * Saves the profile to .runelite/osrs-taskmaster/<name>.json. Runs on the executor, never the
	 * client thread. The name comes from the profile, so this also works after logging out.
	 */
	private void writeFile(String json, String name)
	{
		String file = (name == null ? "profile" : name.replaceAll("[^A-Za-z0-9 _-]", "_")) + ".json";
		try
		{
			File dir = exportDir();
			Files.createDirectories(dir.toPath());
			writeAtomically(new File(dir, file).toPath(), json.getBytes(StandardCharsets.UTF_8));
		}
		catch (IOException ex)
		{
			log.warn("OSRS TaskMaster: could not save the profile file", ex);
		}
	}

	/**
	 * Writes a file so that it's always either the old version or the new one, never half of
	 * one (RuneLite closing mid-write, a full disk, the website reading it meanwhile): the bytes
	 * go to a temp file next to it, which then replaces it in one move.
	 */
	static void writeAtomically(Path target, byte[] data) throws IOException
	{
		Path tmp = Files.createTempFile(target.toAbsolutePath().getParent(), target.getFileName().toString(), ".tmp");
		try
		{
			Files.write(tmp, data);
			try
			{
				Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
			}
			catch (AtomicMoveNotSupportedException ex)
			{
				Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
			}
		}
		finally
		{
			Files.deleteIfExists(tmp); // only still there if something failed
		}
	}

	/**
	 * The profile as JSON, made once and off the client thread (a full profile is a few hundred
	 * KB): saved to the file, uploaded when {@code u} is given, and with {@code apply} judged for
	 * the panel and the completion alerts back on the client thread. Client thread.
	 */
	private void publish(Map<String, Object> snap, Upload u, boolean manual, boolean apply)
	{
		String name = nameOf(snap);
		int s = session;
		if (u != null)
		{
			uploading(manual);
		}
		executor.execute(() ->
		{
			try
			{
				long started = System.nanoTime();
				JsonObject tree = gson.toJsonTree(snap).getAsJsonObject();
				String json = gson.toJson(tree);
				if (log.isDebugEnabled())
				{
					log.debug("OSRS TaskMaster: profile JSON ({} KB) made in {} ms", json.length() / 1024, (System.nanoTime() - started) / 1_000_000);
				}
				writeFile(json, name);
				if (apply)
				{
					clientThread.invokeLater(() ->
					{
						if (s == session)
						{
							applyProfile(tree);
						}
					});
				}
				if (u != null)
				{
					u.profileJson = json;
					sendNow(u, manual);
				}
			}
			catch (RuntimeException ex)
			{
				// Never leave uploads blocked behind one that didn't start.
				log.warn("OSRS TaskMaster: couldn't save or upload the profile", ex);
				if (u != null)
				{
					inFlight = false;
				}
			}
		});
	}

	/** "Copy my profile": update the file, copy the profile for pasting on the website. Client thread. */
	private void copyProfile()
	{
		Map<String, Object> snap = snapshot();
		if (snap == null)
		{
			panel.setStatus(client.getGameState() == GameState.LOGGED_IN ? notReadyText() : "Log in first, then copy your profile.", false);
			return;
		}
		String name = nameOf(snap);
		executor.execute(() ->
		{
			String json = gson.toJson(snap);
			writeFile(json, name);
			SwingUtilities.invokeLater(() ->
			{
				try
				{
					Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(json), null);
					panel.setStatus("Copied at " + now() + ". Open the website and press Ctrl+V.", true);
				}
				catch (IllegalStateException ex)
				{
					panel.setStatus("Couldn't use the clipboard. Use Show profile file and load that file on the website instead.", false);
				}
			});
		});
	}

	private void openExportFolder()
	{
		executor.execute(() ->
		{
			try
			{
				File dir = exportDir();
				Files.createDirectories(dir.toPath());
				LinkBrowser.open(dir.getAbsolutePath());
			}
			catch (IOException ex)
			{
				panel.setStatus("Couldn't open " + exportDir(), false);
			}
		});
	}

	private static String now()
	{
		return new java.text.SimpleDateFormat("HH:mm").format(new java.util.Date());
	}

	/** Automatic update: refresh the profile file, and upload it if Automatic upload is on. Client thread. */
	private void sync(boolean manual)
	{
		Map<String, Object> snap = snapshot();
		if (snap == null)
		{
			return;
		}
		dirty = false;
		lastSyncAt = System.currentTimeMillis();
		pending = null; // this one is newer
		Upload u = null;
		if (!autoUpload())
		{
			panel.setStatus("Profile up to date (" + now() + "). Click Copy my profile to use it on the website.", true);
		}
		else if (inFlight)
		{
			dirty = true; // goes with the next one
		}
		else
		{
			u = new Upload(uploadKey(true), configManager.getRSProfileKey(), client.getAccountHash(), config.publicProfile(), snap);
		}
		// The panel drops suggestions this profile shows finished, without waiting for the website.
		publish(snap, u, manual, true);
	}

	/** A profile kept for when the player leaves the world, with what's needed to upload it then. */
	private static final class Pending
	{
		final Map<String, Object> snap;
		/** This account's upload key, or null when Automatic upload was off. */
		final String key;
		final String profileKey;
		final long account;

		Pending(Map<String, Object> snap, String key, String profileKey, long account)
		{
			this.snap = snap;
			this.key = key;
			this.profileKey = profileKey;
			this.account = account;
		}
	}

	/** Keep a copy of the profile while something has changed since the last update. Client thread. */
	private void keepPending()
	{
		Map<String, Object> snap = snapshot();
		if (snap == null)
		{
			return;
		}
		pendingAt = System.currentTimeMillis();
		// The key is read now: once logged out, the account's own settings may not be readable.
		pending = new Pending(snap, autoUpload() ? uploadKey(true) : null, configManager.getRSProfileKey(), client.getAccountHash());
	}

	/**
	 * Logging out, hopping or a lost connection: the progress made since the last update would
	 * otherwise wait for the next login. Save and upload the copy kept while playing (at most a
	 * minute old). Client thread.
	 */
	private void flushPending()
	{
		Pending p = pending;
		pending = null;
		if (p == null || !dirty || !config.autoSync())
		{
			return;
		}
		dirty = false;
		lastSyncAt = System.currentTimeMillis();
		Upload u = null;
		if (p.key != null && autoUpload())
		{
			if (inFlight)
			{
				dirty = true; // goes out after the next login
			}
			else
			{
				u = new Upload(p.key, p.profileKey, p.account, config.publicProfile(), p.snap);
			}
		}
		// Not judged for alerts: the player has just left the world.
		publish(p.snap, u, false, false);
	}

	// ---- Completion alerts -----------------------------------------------------------------
	//
	// "X completed!" above the player's head and in the chat box when one of their goals, or a
	// suggestion or route step in the panel, is finished. The list comes with the picks, so this
	// works with Automatic upload only. A check reads the profile a couple of ticks after a level
	// or XP target is reached, or after a game message that may mean something was finished.

	@Subscribe
	public void onStatChanged(StatChanged e)
	{
		Integer before = lastLevels.put(e.getSkill(), e.getLevel());
		boolean levelUp = before != null && e.getLevel() > before;
		if (levelUp || completions.xpTargetReached(e.getSkill().getName().toLowerCase(), e.getXp()))
		{
			scheduleCompletionCheck();
		}
	}

	private boolean completionAlertsOn()
	{
		return config.completionChat() || config.completionPopup();
	}

	private void scheduleCompletionCheck()
	{
		if (!completions.isEmpty() && completionAlertsOn() && ticksUntilCompletionCheck <= 0)
		{
			ticksUntilCompletionCheck = 2; // let the varbits that go with it arrive
		}
	}

	private void checkCompletions()
	{
		Map<String, Object> snap = snapshot();
		if (snap == null)
		{
			return;
		}
		// The JSON is made off the client thread, then judged back on it.
		int s = session;
		executor.execute(() ->
		{
			JsonObject tree = gson.toJsonTree(snap).getAsJsonObject();
			clientThread.invokeLater(() ->
			{
				if (s == session)
				{
					applyProfile(tree);
				}
			});
		});
	}

	/** New progress: the panel drops what it shows finished, and anything just finished is announced. */
	private void applyProfile(com.google.gson.JsonObject profile)
	{
		live = live.withProfile(profile);
		LiveProgress now = live;
		panel.setProgress(now);
		announce(completions.check(now::isDone));
	}

	/** The latest goals, and the goals and suggestions to watch. Client thread. */
	private void watchForCompletions(List<Map<String, Object>> goals, List<CompletionTracker.Item> watch)
	{
		completions.setTracked(watch);
		live = live.withGoals(goals);
		LiveProgress now = live;
		panel.setProgress(now);
		// Before the first profile everything would look unfinished, then be announced at login.
		if (now.hasProfile())
		{
			announce(completions.check(now::isDone));
		}
	}

	private void announce(List<CompletionTracker.Item> done)
	{
		for (CompletionTracker.Item i : done)
		{
			if (config.completionChat())
			{
				chatLine((i.goal ? "Goal completed: " : "Suggestion completed: ") + i.label);
			}
			if (config.completionPopup())
			{
				completionOverlay.show(i.label, i.goal ? CompletionOverlay.GOAL_COLOR : CompletionOverlay.PICK_COLOR);
			}
		}
	}

	private static final String CHAT_PREFIX = "TaskMaster: ";

	/** One of this plugin's own chat lines (tags removed): never read as game progress. */
	static boolean isOwnChatLine(String message)
	{
		return message != null && message.startsWith(CHAT_PREFIX);
	}

	/** "TaskMaster: <text>" in the chat box. */
	private void chatLine(String text)
	{
		String message = new ChatMessageBuilder()
			.append(ChatColorType.HIGHLIGHT)
			.append(CHAT_PREFIX)
			.append(ChatColorType.NORMAL)
			.append(text)
			.build();
		chatMessageManager.queue(QueuedMessage.builder()
			.type(ChatMessageType.GAMEMESSAGE)
			.runeLiteFormattedMessage(message)
			.build());
	}

	private void resetCompletions()
	{
		completions.reset();
		slayerWatch.reset();
		completionOverlay.clear();
		live = LiveProgress.NONE;
		if (panel != null)
		{
			panel.setProgress(live);
		}
		lastLevels.clear();
		ticksUntilCompletionCheck = -1;
	}

	// ---- Automatic upload ----------------------------------------------------------------
	//
	// Each OSRS account gets its own secret upload key, kept in that account's RuneLite profile.
	// The server and the website derive the same two values from it (see sync/src/index.js):
	//   profile id  : read-only link, safe to share
	//   edit token  : lets the website save goals; only in the link the panel opens for you

	private static final String KEY_UPLOAD = "uploadKey";

	/** This account's upload key, created on first use. Needs a logged-in account. */
	private String uploadKey(boolean create)
	{
		String key = configManager.getRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD);
		if ((key == null || key.isEmpty()) && create)
		{
			byte[] bytes = new byte[32];
			new SecureRandom().nextBytes(bytes);
			key = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
			configManager.setRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD, key);
		}
		return key == null || key.isEmpty() ? null : key;
	}

	static String deriveId(String key)
	{
		return sha256B64url("tm-id:" + key).substring(0, 22);
	}

	static String deriveEditToken(String key)
	{
		return sha256B64url("tm-edit:" + key).substring(0, 32);
	}

	private static String sha256B64url(String text)
	{
		try
		{
			byte[] d = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
			return Base64.getUrlEncoder().withoutPadding().encodeToString(d);
		}
		catch (NoSuchAlgorithmException e)
		{
			throw new IllegalStateException(e);
		}
	}

	private String serverUrl()
	{
		String server = launchUploadServer.isEmpty() ? config.uploadServer() : launchUploadServer;
		return server.trim().replaceAll("/+$", "");
	}

	/** Automatic upload: switched on in settings, or for this run by Test Auto-Upload.bat. */
	private boolean autoUpload()
	{
		return config.autoUpload() || launchUpload;
	}

	private String websiteUrl()
	{
		return launchWebsite.isEmpty() ? config.websiteUrl().trim() : launchWebsite;
	}

	/**
	 * An upload ready to send: built while logged in (the key and the account can't be read once
	 * logged out), so it can still go after logging out. The profile is a map nothing changes any
	 * more; its JSON is made once, off the client thread.
	 */
	private static final class Upload
	{
		final String key;
		/** The account's RuneLite profile key, so the upload key can be checked after logging out. */
		final String profileKey;
		final long account;
		final boolean isPublic;
		final Map<String, Object> snap;
		/** The profile as JSON, once made (by publish, or by body()). */
		volatile String profileJson;

		Upload(String key, String profileKey, long account, boolean isPublic, Map<String, Object> snap)
		{
			this.key = key;
			this.profileKey = profileKey;
			this.account = account;
			this.isPublic = isPublic;
			this.snap = snap;
		}

		/** The request body. Off the client thread: it may have to make the profile's JSON. */
		String body(Gson gson)
		{
			String p = profileJson;
			if (p == null)
			{
				profileJson = p = gson.toJson(snap);
			}
			return uploadBody(gson, p, isPublic, account);
		}
	}

	/**
	 * {"profile": ..., "public": ..., "account": "..."} around profile JSON already made, so the
	 * profile isn't turned into JSON twice. The account lets the server keep a public name with the
	 * account that owns it; the server stores only a hash of it, never the value itself.
	 */
	static String uploadBody(Gson gson, String profileJson, boolean isPublic, long account)
	{
		return "{\"profile\":" + profileJson + ",\"public\":" + isPublic + ",\"account\":" + gson.toJson(String.valueOf(account)) + "}";
	}

	/** The upload key kept under a RuneLite profile key (readable after logging out too), or null. Any thread. */
	private String storedKey(String profileKey)
	{
		String k = profileKey == null ? null : configManager.getConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_UPLOAD);
		return k == null || k.isEmpty() ? null : k;
	}

	/** Something must go out again later: noted on the client thread, where `dirty` is read. Any thread. */
	private void markDirty()
	{
		clientThread.invokeLater(() ->
		{
			dirty = true;
		});
	}

	/** An upload is starting: nothing else may start until its reply. Any thread. */
	private void uploading(boolean manual)
	{
		inFlight = true;
		panel.setStatus(manual ? "Uploading..." : "Auto-uploading...", true);
	}

	/** Seconds to wait from a reply's Retry-After header: 1 to 120, 30 when it's missing or odd. */
	static int retryAfterSeconds(String header)
	{
		try
		{
			return Math.max(1, Math.min(120, Integer.parseInt(header == null ? "" : header.trim())));
		}
		catch (NumberFormatException e)
		{
			return 30;
		}
	}

	/**
	 * The server keeps uploads at least 30 seconds apart and says when to send again (429). Send
	 * then: the latest progress if still playing on the same account, otherwise this upload as it
	 * was (it may be the one from logging out). Any thread.
	 */
	private void retryLater(Upload u, int seconds)
	{
		retry = u;
		clientThread.invokeLater(() ->
		{
			if (!retryScheduled)
			{
				retryScheduled = true;
				executor.schedule(() -> clientThread.invokeLater(this::sendRetry), seconds, TimeUnit.SECONDS);
			}
		});
	}

	private void sendRetry()
	{
		retryScheduled = false;
		Upload u = retry;
		retry = null;
		if (u == null || !autoUpload())
		{
			return;
		}
		if (settle.settled() && client.getAccountHash() == u.account)
		{
			sync(false);
		}
		else if (!inFlight)
		{
			send(u, false);
		}
	}

	/** Send an upload made earlier (a retry). Client thread. */
	private void send(Upload u, boolean manual)
	{
		uploading(manual);
		executor.execute(() ->
		{
			try
			{
				sendNow(u, manual);
			}
			catch (RuntimeException ex)
			{
				log.warn("OSRS TaskMaster: couldn't send the upload", ex);
				inFlight = false;
			}
		});
	}

	/**
	 * Build the request and send it; the caller has already called uploading(). On the executor:
	 * the body may have to be made into JSON first. Network replies change plugin state only
	 * through the client thread (markDirty, fetchPicks, retryLater).
	 */
	private void sendNow(Upload u, boolean manual)
	{
		// Links reset or data deleted since this upload was made (a retry, or the one kept for
		// logging out): its key no longer belongs to the account, and sending it would bring the
		// old profile back under links that were meant to stop working.
		if (u.profileKey != null && !u.key.equals(storedKey(u.profileKey)))
		{
			inFlight = false;
			return;
		}
		Request request;
		try
		{
			request = new Request.Builder()
				.url(serverUrl() + "/v1/profile")
				.header("Authorization", "Bearer " + u.key)
				.put(RequestBody.create(JSON, u.body(gson)))
				.build();
		}
		catch (IllegalArgumentException ex)
		{
			inFlight = false;
			panel.setStatus("The Upload server address in the plugin settings isn't valid.", false);
			return;
		}
		int s = session;
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				inFlight = false;
				markDirty();
				// Name the address: a wrong or not-yet-running Upload server setting is the usual cause.
				panel.setStatus("Couldn't reach the upload server (" + serverUrl() + "). Your profile is saved on this PC and will upload later.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				inFlight = false;
				try (Response r = response)
				{
					if (r.code() == 429)
					{
						// Too soon after the last upload: this one goes once the server says it can.
						int wait = retryAfterSeconds(r.header("Retry-After"));
						if (s == session)
						{
							retryLater(u, wait);
						}
						panel.setStatus("Uploaded a moment ago, so your latest progress follows in " + wait + " s.", true);
						return;
					}
					String text = r.body() == null ? "" : r.body().string();
					Map<?, ?> reply = parse(text);
					if (r.isSuccessful())
					{
						Object note = reply.get("note");
						boolean isPublic = Boolean.TRUE.equals(reply.get("public"));
						panel.setStatus(note instanceof String ? (String) note
							: "Uploaded at " + now() + (isPublic ? " (public)." : " (private: only your link can see it)."), note == null);
						if (s == session)
						{
							clientThread.invokeLater(TaskMasterPlugin.this::fetchPicks);
						}
					}
					else
					{
						if (r.code() >= 500)
						{
							markDirty();
						}
						Object err = reply.get("error");
						panel.setStatus("Upload failed: " + (err instanceof String ? err : "server error " + r.code()), false);
					}
				}
				catch (IOException ex)
				{
					markDirty();
					panel.setStatus("Upload failed while reading the server's reply.", false);
				}
			}
		});
	}

	private Map<?, ?> parse(String json)
	{
		try
		{
			Map<?, ?> m = gson.fromJson(json, Map.class);
			return m == null ? Collections.emptyMap() : m;
		}
		catch (RuntimeException ex)
		{
			return Collections.emptyMap();
		}
	}

	/** Open website: with Automatic upload on, opens your own live profile (with goal editing). */
	private void openWebsite()
	{
		openWebsiteOn(null);
	}

	/** Open the website, on one suggestion if given (a row in the panel's list). */
	private void openWebsiteOn(String pickId)
	{
		String site = websiteUrl();
		String key = autoUpload() ? uploadKey(false) : null;
		if (key == null)
		{
			LinkBrowser.browse(site);
			return;
		}
		// Everything after # stays in the browser: it's never sent to the website's host.
		String link = site + "#id=" + deriveId(key) + "&edit=" + deriveEditToken(key);
		if (pickId != null)
		{
			try
			{
				link += "&focus=" + java.net.URLEncoder.encode(pickId, "UTF-8").replace("+", "%20");
			}
			catch (java.io.UnsupportedEncodingException e)
			{
				throw new IllegalStateException(e);
			}
		}
		LinkBrowser.browse(link);
	}

	// ---- Your next grinds: the website's picks, shown in the panel ------------------------

	/**
	 * The panel's Sync button: refresh the profile and upload it now (the upload then fetches the
	 * website's latest list), so finished tasks drop off. Not logged in: just fetch the list.
	 * (It used to sit next to an Upload now button that did the same.)
	 */
	private void syncPicks()
	{
		if (settle.settled() && autoUpload())
		{
			sync(true);
			return;
		}
		// Logged in, but the game is still sending progress after a login or hop: say why nothing
		// was uploaded, and show the website's current list meanwhile.
		if (autoUpload() && client.getGameState() == GameState.LOGGED_IN)
		{
			panel.setStatus(notReadyText(), false);
		}
		fetchPicks();
	}

	/** Fetch the suggestions the website last saved for this account. Client thread. */
	private void fetchPicks()
	{
		lastPicksFetchAt = System.currentTimeMillis();
		String key = autoUpload() ? uploadKey(false) : null;
		// While links are being reset or the data deleted, the old id is on its way out: a 404
		// for it would empty the panel for nothing.
		if (key == null || linksChanging)
		{
			return;
		}
		Request request;
		try
		{
			request = new Request.Builder().url(serverUrl() + "/v1/picks/" + deriveId(key)).get().build();
		}
		catch (IllegalArgumentException ex)
		{
			return;
		}
		int s = session;
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				// Keep showing the last list; the status line already reports upload problems.
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try (Response r = response)
				{
					// A reply for a stopped plugin, another account or links reset since: not ours.
					if (s != session || linksChanging || !key.equals(uploadKey(false)))
					{
						return;
					}
					if (r.code() == 404)
					{
						panel.setPicks(null, 0); // nothing uploaded yet
						return;
					}
					if (!r.isSuccessful() || r.body() == null)
					{
						return;
					}
					Picks.Reply reply = gson.fromJson(r.body().string(), Picks.Reply.class);
					if (reply != null)
					{
						panel.setPicks(reply.picks, reply.picksAt == null ? 0 : reply.picksAt);
						List<CompletionTracker.Item> watch = CompletionTracker.watchList(reply);
						List<Map<String, Object>> goals = reply.goals;
						clientThread.invokeLater(() -> watchForCompletions(goals, watch));
					}
				}
				catch (IOException | RuntimeException ex)
				{
					log.debug("OSRS TaskMaster: couldn't read picks", ex);
				}
			}
		});
	}

	// Game interface sprites for the panel, read live from the game's own files, so they always
	// match the game: the PvP skull for Wilderness rows and an icon per suggestion category.
	private static final Object[][] PANEL_SPRITES = {
		{"skull", net.runelite.api.gameval.SpriteID.HEADICONS_PK},
		{"quests", net.runelite.api.gameval.SpriteID.AchievementDiaryIcons.BLUE_QUESTS},
		{"diaries", net.runelite.api.gameval.SpriteID.AchievementDiaryIcons.GREEN_ACHIEVEMENT_DIARIES},
		{"combat", net.runelite.api.gameval.SpriteID.CaTierSwordsSmall._3},
		{"clog", 6390}, // hiscores "collections logged"
		{"pets", 6390},
	};
	private final Map<String, BufferedImage> gameSprites = new java.util.concurrent.ConcurrentHashMap<>();

	private void loadGameSprites()
	{
		for (Object[] s : PANEL_SPRITES)
		{
			String name = (String) s[0];
			spriteManager.getSpriteAsync((Integer) s[1], 0, img ->
			{
				if (img != null)
				{
					gameSprites.put(name, img);
					panel.iconsChanged();
				}
			});
		}
	}

	private BufferedImage skillIcon(String skill)
	{
		try
		{
			return skillIconManager.getSkillImage(Skill.valueOf(skill.toUpperCase()), true);
		}
		catch (IllegalArgumentException ex)
		{
			return null; // a skill this client doesn't know
		}
	}

	/**
	 * Make it a goal (right-click a row in Your next grinds): the service adds the goal the website
	 * saved with that suggestion, so it's exactly what the website's own button would add. Needs
	 * the edit token, which this plugin derives from the upload key like the owner's link does.
	 */
	private void makeGoal(Picks.Pick pick)
	{
		String key = autoUpload() ? uploadKey(false) : null;
		if (key == null)
		{
			panel.setStatus("Turn on Automatic upload in the plugin settings and log in first.", false);
			return;
		}
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("pick", pick.id);
		Request request;
		try
		{
			request = new Request.Builder()
				.url(serverUrl() + "/v1/goals/" + deriveId(key))
				.header("X-Edit-Token", deriveEditToken(key))
				.post(RequestBody.create(JSON, gson.toJson(body)))
				.build();
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The Upload server address in the plugin settings isn't valid.", false);
			return;
		}
		panel.setStatus("Adding goal...", true);
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				panel.setStatus("Couldn't reach the upload server (" + serverUrl() + "), so the goal wasn't added.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try (Response r = response)
				{
					Map<?, ?> reply = parse(r.body() == null ? "" : r.body().string());
					if (r.isSuccessful())
					{
						boolean added = Boolean.TRUE.equals(reply.get("added"));
						panel.goalAdded(pick.id);
						panel.setStatus((added ? "New goal: " : "Already a goal: ") + pick.title
							+ (added ? ". It shows on the website next time it loads." : "."), true);
					}
					else
					{
						Object err = reply.get("error");
						panel.setStatus("Couldn't add the goal: " + (err instanceof String ? err : "server error " + r.code()), false);
					}
				}
				catch (IOException ex)
				{
					panel.setStatus("Couldn't add the goal: the server's reply didn't arrive.", false);
				}
			}
		});
	}

	/** Copy share link: a read-only link to your uploaded profile. */
	private void copyShareLink()
	{
		String key = uploadKey(false);
		if (!autoUpload() || key == null)
		{
			panel.setStatus("Turn on Automatic upload in the plugin settings and log in first.", false);
			return;
		}
		String link = websiteUrl() + "#id=" + deriveId(key);
		SwingUtilities.invokeLater(() ->
		{
			try
			{
				Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(link), null);
				panel.setStatus("Share link copied. Anyone with it can view your suggestions, but not change your goals.", true);
			}
			catch (IllegalStateException ex)
			{
				// Another program has the clipboard open for a moment.
				panel.setStatus("Couldn't use the clipboard, so the link wasn't copied. Try Copy share link again.", false);
			}
		});
	}

	/**
	 * Reset my links: the server moves the profile, goals and picks to a new key, so every old
	 * link stops working (how a leaked owner link is revoked). The new key is only kept once the
	 * server has confirmed. Uploads wait meanwhile, so none can recreate the old profile.
	 */
	private void resetLinks()
	{
		String oldKey = uploadKey(false);
		if (!autoUpload() || oldKey == null)
		{
			panel.setStatus("Nothing has been uploaded for this account, so there are no links to reset.", true);
			return;
		}
		if (inFlight)
		{
			panel.setStatus("An upload is in progress. Try Reset my links again in a moment.", false);
			return;
		}
		byte[] bytes = new byte[32];
		new SecureRandom().nextBytes(bytes);
		String newKey = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
		Map<String, Object> body = new LinkedHashMap<>();
		body.put("newKey", newKey);
		Request request;
		try
		{
			request = new Request.Builder()
				.url(serverUrl() + "/v1/profile/rotate")
				.header("Authorization", "Bearer " + oldKey)
				.post(RequestBody.create(JSON, gson.toJson(body)))
				.build();
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The Upload server address in the plugin settings isn't valid.", false);
			return;
		}
		// The key is written for this account even if the player logs out or switches account
		// before the reply comes.
		String profileKey = configManager.getRSProfileKey();
		inFlight = true;
		linksChanging = true;
		panel.setStatus("Resetting your links...", true);
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				linksChanging = false;
				inFlight = false;
				panel.setStatus("Couldn't reach the upload server, so your links weren't changed. Try again later.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				boolean reset = false;
				try (Response r = response)
				{
					if (r.isSuccessful() || r.code() == 404)
					{
						// 404: nothing on the server yet, so a new key alone gives new links. Kept
						// before uploads can start again, so none goes out under the old key.
						setStoredKey(profileKey, newKey);
						reset = true;
						panel.setStatus("Your links were reset. Old links no longer work; use Open website and Copy share link for the new ones.", true);
					}
					else
					{
						panel.setStatus("The server couldn't reset your links (error " + r.code() + "). Nothing was changed.", false);
					}
				}
				finally
				{
					linksChanging = false;
					inFlight = false;
				}
				if (reset)
				{
					clientThread.invokeLater(TaskMasterPlugin.this::fetchPicks);
				}
			}
		});
	}

	/**
	 * The panel's upload parts: its upload buttons, list and help while Automatic upload is on,
	 * and Delete my uploaded data whenever this account has an upload key, so data uploaded
	 * before upload was switched off can still be deleted. Players who never used it don't see it.
	 */
	private void showUploadMode()
	{
		panel.setUploadEnabled(autoUpload(), uploadKey(false) != null);
	}

	/** Another account logged in: its own upload key decides whether Delete my uploaded data shows. */
	@Subscribe
	public void onRuneScapeProfileChanged(RuneScapeProfileChanged e)
	{
		showUploadMode();
	}

	/** Store (or with null, remove) the upload key under a RuneLite profile key. Any thread. */
	private void setStoredKey(String profileKey, String key)
	{
		if (profileKey == null)
		{
			if (key == null)
			{
				configManager.unsetRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD);
			}
			else
			{
				configManager.setRSProfileConfiguration(TaskMasterConfig.GROUP, KEY_UPLOAD, key);
			}
		}
		else if (key == null)
		{
			configManager.unsetConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_UPLOAD);
		}
		else
		{
			configManager.setConfiguration(TaskMasterConfig.GROUP, profileKey, KEY_UPLOAD, key);
		}
	}

	/**
	 * Uploaded data deleted, Automatic upload switched off or the server changed: the goals,
	 * suggestions and route from the server no longer apply. Slayer alerts stay (they need no
	 * upload). Client thread.
	 */
	private void forgetUploadedState()
	{
		completions.setTracked(Collections.emptyList());
		live = live.withGoals(null);
		panel.setProgress(live);
		panel.setPicks(null, 0);
		pending = null;
		retry = null;
	}

	/** Delete uploaded data: removes it from the server, turns uploads off and retires the key. */
	private void deleteUploadedData()
	{
		String key = uploadKey(false);
		if (key == null)
		{
			panel.setStatus("Nothing has been uploaded for this account.", true);
			return;
		}
		Request request;
		try
		{
			request = new Request.Builder().url(serverUrl() + "/v1/profile").header("Authorization", "Bearer " + key).delete().build();
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The Upload server address in the plugin settings isn't valid.", false);
			return;
		}
		// An upload still on its way could arrive after the delete and recreate the profile under a
		// key this plugin is about to forget (so it could never be deleted from here). Wait for it,
		// and hold new uploads back until the delete is done.
		if (inFlight)
		{
			panel.setStatus("An upload is in progress. Try Delete uploaded data again in a moment.", false);
			return;
		}
		String profileKey = configManager.getRSProfileKey();
		inFlight = true;
		linksChanging = true;
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				linksChanging = false;
				inFlight = false;
				panel.setStatus("Couldn't reach the upload server, so nothing was deleted. Try again later.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try
				{
					response.close();
					if (!response.isSuccessful())
					{
						panel.setStatus("The server couldn't delete your data (error " + response.code() + "). Try again later.", false);
						return;
					}
					// A new key next time means old links stop working, even if uploads are switched back on.
					launchUpload = false;
					configManager.setConfiguration(TaskMasterConfig.GROUP, "autoUpload", false);
					setStoredKey(profileKey, null);
					// Straight to the panel and the alerts: the setting may not have changed (a test
					// run has it off already), so no ConfigChanged would do it.
					clientThread.invokeLater(() ->
					{
						forgetUploadedState();
						showUploadMode(); // the key is gone, so Delete my uploaded data goes too
					});
					panel.setStatus("Your uploaded profile and goals were deleted, and Automatic upload is off.", true);
				}
				finally
				{
					// Only now: uploads are off and the key is gone, so none can recreate the profile.
					linksChanging = false;
					inFlight = false;
				}
			}
		});
	}

	@Subscribe
	public void onConfigChanged(ConfigChanged e)
	{
		if (!TaskMasterConfig.GROUP.equals(e.getGroup()))
		{
			return;
		}
		if ("autoUpload".equals(e.getKey()) || "publicProfile".equals(e.getKey()))
		{
			if ("autoUpload".equals(e.getKey()))
			{
				// Switching it in settings during a test run: the tester's choice wins from now on.
				launchUpload = false;
			}
			showUploadMode();
			// Upload straight away so the website reflects the change.
			if (autoUpload())
			{
				clientThread.invokeLater(() -> sync(true));
			}
			else if ("autoUpload".equals(e.getKey()))
			{
				// Goal and suggestion alerts come with the uploaded list: switched off, they stop.
				clientThread.invokeLater(this::forgetUploadedState);
			}
		}
		else if ("uploadServer".equals(e.getKey()))
		{
			// Another server: its list (or none) replaces the old one's.
			clientThread.invokeLater(() ->
			{
				forgetUploadedState();
				if (autoUpload())
				{
					fetchPicks();
				}
			});
		}
	}

	private Map<String, Object> collectionLog()
	{
		Map<String, Object> out = new LinkedHashMap<>();
		out.put("obtained", client.getVarpValue(VarPlayerID.COLLECTION_COUNT));
		out.put("total", client.getVarpValue(VarPlayerID.COLLECTION_COUNT_MAX));
		Map<String, Object> cats = new LinkedHashMap<>();
		cats.put("Bosses", pair(VarPlayerID.COLLECTION_COUNT_BOSSES, VarPlayerID.COLLECTION_COUNT_BOSSES_MAX));
		cats.put("Raids", pair(VarPlayerID.COLLECTION_COUNT_RAIDS, VarPlayerID.COLLECTION_COUNT_RAIDS_MAX));
		cats.put("Clues", pair(VarPlayerID.COLLECTION_COUNT_CLUES, VarPlayerID.COLLECTION_COUNT_CLUES_MAX));
		cats.put("Minigames", pair(VarPlayerID.COLLECTION_COUNT_MINIGAMES, VarPlayerID.COLLECTION_COUNT_MINIGAMES_MAX));
		cats.put("Other", pair(VarPlayerID.COLLECTION_COUNT_OTHER, VarPlayerID.COLLECTION_COUNT_OTHER_MAX));
		out.put("categories", cats);

		// Prefer the full layout from the cache; fall back to pages seen on screen.
		Map<String, ProgressStore.Page> layout = new LinkedHashMap<>(clogLayout());
		store.clogPages.forEach(layout::putIfAbsent);

		// The collection log search sometimes reports an owned item under a variant id (e.g. a
		// Dossier as 30805 while the page lists 30803). Owned ids that aren't on any page are
		// matched to page slots by name instead.
		java.util.Set<Integer> layoutIds = new java.util.HashSet<>();
		layout.values().forEach(pg -> layoutIds.addAll(pg.items));
		Map<String, Integer> unmatchedByName = new java.util.HashMap<>();
		store.clogItems.forEach((id, qty) ->
		{
			if (qty > 0 && !layoutIds.contains(id))
			{
				ItemComposition c = itemManager.getItemComposition(id);
				if (c != null)
				{
					unmatchedByName.merge(c.getName().toLowerCase(), qty, Math::max);
				}
			}
		});

		Map<String, Object> pages = new LinkedHashMap<>();
		for (Map.Entry<String, ProgressStore.Page> p : layout.entrySet())
		{
			Map<String, Object> page = new LinkedHashMap<>();
			page.put("tab", p.getValue().tab);
			List<Map<String, Object>> items = new ArrayList<>();
			for (int id : p.getValue().items)
			{
				Map<String, Object> it = new LinkedHashMap<>();
				it.put("id", id);
				ItemComposition comp = itemManager.getItemComposition(id);
				String name = comp == null ? String.valueOf(id) : comp.getName();
				it.put("name", name);
				int qty = store.clogItems.getOrDefault(id, 0);
				if (qty <= 0)
				{
					qty = unmatchedByName.getOrDefault(name.toLowerCase(), 0);
				}
				it.put("quantity", qty);
				items.add(it);
			}
			page.put("items", items);
			pages.put(p.getKey(), page);
		}
		out.put("pages", pages);
		Map<String, Integer> obtained = new LinkedHashMap<>();
		store.clogItems.forEach((k, v) -> { if (v > 0) obtained.put(String.valueOf(k), v); });
		out.put("items", obtained);
		return out;
	}

	private Map<String, ProgressStore.Page> clogLayoutCache;

	/** Every collection log page and its items, read from the game cache once per session. */
	private Map<String, ProgressStore.Page> clogLayout()
	{
		if (clogLayoutCache != null && !clogLayoutCache.isEmpty())
		{
			return clogLayoutCache;
		}
		Map<String, ProgressStore.Page> out = new LinkedHashMap<>();
		int itemSlots = 0;
		try
		{
			EnumComposition tabs = client.getEnum(CLOG_TABS_ENUM);
			int[] tabStructs = tabs == null ? new int[0] : tabs.getIntVals();
			for (int t = 0; t < tabStructs.length; t++)
			{
				StructComposition tab = client.getStructComposition(tabStructs[t]);
				EnumComposition pageEnum = tab == null ? null : client.getEnum(tab.getIntValue(PARAM_CLOG_TAB_PAGES));
				if (pageEnum == null)
				{
					continue;
				}
				for (int pageStructId : pageEnum.getIntVals())
				{
					StructComposition ps = client.getStructComposition(pageStructId);
					if (ps == null)
					{
						continue;
					}
					String name = ps.getStringValue(PARAM_CLOG_PAGE_NAME);
					EnumComposition itemEnum = client.getEnum(ps.getIntValue(PARAM_CLOG_PAGE_ITEMS));
					if (name == null || name.isEmpty() || itemEnum == null)
					{
						continue;
					}
					ProgressStore.Page page = new ProgressStore.Page();
					page.tab = t < CLOG_TABS.length ? CLOG_TABS[t] : "Other";
					for (int itemId : itemEnum.getIntVals())
					{
						page.items.add(itemId);
					}
					itemSlots += page.items.size();
					out.put(name, page);
				}
			}
		}
		catch (Exception ex)
		{
			log.warn("OSRS TaskMaster: could not read the collection log layout from cache", ex);
		}
		log.info("OSRS TaskMaster: read {} collection log pages ({} item slots) from cache", out.size(), itemSlots);
		clogLayoutCache = out;
		return out;
	}

	private Map<String, Integer> pair(int obtainedVarp, int maxVarp)
	{
		Map<String, Integer> m = new LinkedHashMap<>();
		m.put("obtained", client.getVarpValue(obtainedVarp));
		m.put("total", client.getVarpValue(maxVarp));
		return m;
	}

	/** Sidebar icon: the task scroll, 16x16 (same design as icon.png and the website's icon.svg). */
	private static BufferedImage icon()
	{
		return ImageUtil.loadImageResource(TaskMasterPlugin.class, "panel_icon.png");
	}
}
