package com.osrstaskmaster;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import java.util.function.Consumer;
import java.util.function.IntSupplier;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import javax.inject.Inject;
import javax.inject.Singleton;
import lombok.extern.slf4j.Slf4j;
import net.runelite.api.ChatMessageType;
import net.runelite.api.Skill;
import net.runelite.api.events.StatChanged;
import net.runelite.client.callback.ClientThread;
import net.runelite.client.chat.ChatColorType;
import net.runelite.client.chat.ChatMessageBuilder;
import net.runelite.client.chat.ChatMessageManager;
import net.runelite.client.chat.QueuedMessage;

/**
 * Completion alerts: "X completed!" above the player's head and in the chat box when one of their
 * goals, or a suggestion or route step in the panel, is finished. The list comes with the picks,
 * so this works with Automatic upload only (Slayer task alerts need no upload). A check reads the
 * profile a couple of ticks after a level or XP target is reached, or after a game message that
 * may mean something was finished. Client thread, except where noted.
 */
@Slf4j
@Singleton
class CompletionAlerts
{
	/** Game messages after which something may be finished: quests, diaries, CAs, log slots. */
	private static final Pattern MAYBE_DONE = Pattern.compile("(?i)congratulations|well done|collection log");
	private static final String CHAT_PREFIX = "TaskMaster: ";
	/** A list item finishing this soon after the game's own message of the same kind is the same event. */
	private static final long GAME_POPUP_WINDOW_MS = 15_000;

	@Inject private TaskMasterConfig config;
	@Inject private Gson gson;
	@Inject private ClientThread clientThread;
	@Inject private ScheduledExecutorService executor;
	@Inject private ChatMessageManager chatMessageManager;
	@Inject private CompletionOverlay overlay;

	/** When the game's own message last raised a pop-up, per kind. */
	private final Map<String, Long> gamePopupAt = new HashMap<>();
	private final CompletionTracker completions = new CompletionTracker();
	private final Map<Skill, Integer> lastLevels = new EnumMap<>(Skill.class);
	private int ticksUntilCheck = -1;
	/** The latest profile and goals, as the panel and the alerts judge them. */
	private LiveProgress live = LiveProgress.NONE;

	private Supplier<Map<String, Object>> snapshot;
	private IntSupplier session;
	private Consumer<LiveProgress> progressSink;

	/**
	 * What the plugin provides: the profile (null when it can't be read now), the current session
	 * number (replies from an older one are ignored), and where new progress goes (the panel).
	 */
	void init(Supplier<Map<String, Object>> snapshot, IntSupplier session, Consumer<LiveProgress> progressSink)
	{
		this.snapshot = snapshot;
		this.session = session;
		this.progressSink = progressSink;
	}

	/** Returns whether this was a level-up (an important change: see UploadService.changed). */
	boolean onStatChanged(StatChanged e)
	{
		Integer before = lastLevels.put(e.getSkill(), e.getLevel());
		boolean levelUp = before != null && e.getLevel() > before;
		if (levelUp || completions.xpTargetReached(e.getSkill().getName().toLowerCase(), e.getXp()))
		{
			scheduleCheck();
		}
		return levelUp;
	}

	/**
	 * A game message that isn't one of ours: it may mean something was finished. Returns whether
	 * it did (a quest, diary, combat task, level or collection log slot): an important change.
	 */
	boolean onGameMessage(String message)
	{
		GameCompletions.Popup popup = GameCompletions.parse(message);
		if (popup != null && config.completionPopup())
		{
			log.debug("OSRS TaskMaster: game completion pop-up ({}): {}", popup.kind, popup.text);
			gamePopupAt.put(popup.kind, System.currentTimeMillis());
			overlay.show(popup);
		}
		boolean maybeDone = MAYBE_DONE.matcher(message).find();
		if (maybeDone)
		{
			scheduleCheck();
		}
		return popup != null || maybeDone;
	}

	/** Once per game tick, after login settles: runs the check that was scheduled. */
	void tick()
	{
		if (ticksUntilCheck > 0 && --ticksUntilCheck == 0)
		{
			check();
		}
	}

	private boolean alertsOn()
	{
		return config.completionChat() || config.completionPopup();
	}

	private void scheduleCheck()
	{
		if (!completions.isEmpty() && alertsOn() && ticksUntilCheck <= 0)
		{
			ticksUntilCheck = 2; // let the varbits that go with it arrive
		}
	}

	private void check()
	{
		Map<String, Object> snap = snapshot.get();
		if (snap == null)
		{
			return;
		}
		// The JSON is made off the client thread, then judged back on it.
		int s = session.getAsInt();
		executor.execute(() ->
		{
			JsonObject tree = gson.toJsonTree(snap).getAsJsonObject();
			clientThread.invokeLater(() ->
			{
				if (s == session.getAsInt())
				{
					applyProfile(tree);
				}
			});
		});
	}

	/** New progress: the panel drops what it shows finished, and anything just finished is announced. */
	void applyProfile(JsonObject profile)
	{
		live = live.withProfile(profile);
		LiveProgress now = live;
		progressSink.accept(now);
		announce(inGame(completions.check(now::isDone), now));
	}

	/** The latest goals, and the goals and suggestions to watch. */
	void watch(List<Map<String, Object>> goals, List<CompletionTracker.Item> watch)
	{
		completions.setTracked(watch);
		live = live.withGoals(goals);
		LiveProgress now = live;
		progressSink.accept(now);
		// Before the first profile everything would look unfinished, then be announced at login.
		if (now.hasProfile())
		{
			announce(inGame(completions.check(now::isDone), now));
		}
	}

	/**
	 * Uploaded data deleted, Automatic upload switched off or the server changed: the goals,
	 * suggestions and route from the server no longer apply.
	 */
	void forgetGoals()
	{
		completions.setTracked(Collections.emptyList());
		live = live.withGoals(null);
		progressSink.accept(live);
	}

	/** A different account, or the plugin stopping: nothing carries over. */
	void reset()
	{
		completions.reset();
		gamePopupAt.clear();
		overlay.clear();
		live = LiveProgress.NONE;
		progressSink.accept(live);
		lastLevels.clear();
		ticksUntilCheck = -1;
	}

	/** Drops what only the website can finish (a goal ticked by hand), which didn't happen in game. */
	static List<CompletionTracker.Item> inGame(List<CompletionTracker.Item> done, LiveProgress now)
	{
		List<CompletionTracker.Item> out = new ArrayList<>();
		for (CompletionTracker.Item i : done)
		{
			if (now.judgedInGame(i.key))
			{
				out.add(i);
			}
		}
		return out;
	}

	private void announce(List<CompletionTracker.Item> done)
	{
		for (CompletionTracker.Item i : done)
		{
			if (config.completionChat())
			{
				chatLine((i.goal ? "Goal completed: " : "Suggestion completed: ") + i.label);
			}
			if (config.completionPopup() && !alreadyPopped(i.key))
			{
				overlay.show(i.label, i.goal ? CompletionOverlay.GOAL_COLOR : CompletionOverlay.PICK_COLOR);
			}
			else
			{
				log.debug("OSRS TaskMaster: no list pop-up for {} (popup setting {}, game pop-up just shown)",
					i.key, config.completionPopup());
			}
		}
	}

	/** The game's own message just raised a pop-up of this kind: a second one for the same thing would double up. */
	private boolean alreadyPopped(String key)
	{
		String kind = GameCompletions.kindOfKey(key);
		Long at = kind == null ? null : gamePopupAt.get(kind);
		return at != null && System.currentTimeMillis() - at < GAME_POPUP_WINDOW_MS;
	}

	/** "Abyssal demons task completed!" above the player, and a chat line. Needs no upload. */
	void slayerTaskDone(SlayerTaskWatch.Done done)
	{
		if (config.completionChat())
		{
			chatLine("Slayer task completed: " + done.chatText());
		}
		if (config.completionPopup())
		{
			overlay.show(done.popupLabel(), CompletionOverlay.SLAYER_COLOR);
		}
	}

	/** The upload service is busy (or back): a chat line, if the player wants them. Client thread. */
	void uploadNotice(String text)
	{
		if (config.uploadChat())
		{
			chatLine(text);
		}
	}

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
}
