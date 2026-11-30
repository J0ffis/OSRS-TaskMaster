package com.osrstaskmaster;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import java.util.function.Consumer;
import java.util.function.IntSupplier;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import javax.inject.Inject;
import javax.inject.Singleton;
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
@Singleton
class CompletionAlerts
{
	/** Game messages after which something may be finished: quests, diaries, CAs, log slots. */
	private static final Pattern MAYBE_DONE = Pattern.compile("(?i)congratulations|well done|collection log");
	private static final String CHAT_PREFIX = "TaskMaster: ";

	@Inject private TaskMasterConfig config;
	@Inject private Gson gson;
	@Inject private ClientThread clientThread;
	@Inject private ScheduledExecutorService executor;
	@Inject private ChatMessageManager chatMessageManager;
	@Inject private CompletionOverlay overlay;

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

	void onStatChanged(StatChanged e)
	{
		Integer before = lastLevels.put(e.getSkill(), e.getLevel());
		boolean levelUp = before != null && e.getLevel() > before;
		if (levelUp || completions.xpTargetReached(e.getSkill().getName().toLowerCase(), e.getXp()))
		{
			scheduleCheck();
		}
	}

	/** A game message that isn't one of ours: it may mean something was finished. */
	void onGameMessage(String message)
	{
		if (MAYBE_DONE.matcher(message).find())
		{
			scheduleCheck();
		}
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
		announce(completions.check(now::isDone));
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
			announce(completions.check(now::isDone));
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
		overlay.clear();
		live = LiveProgress.NONE;
		progressSink.accept(live);
		lastLevels.clear();
		ticksUntilCheck = -1;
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
				overlay.show(i.label, i.goal ? CompletionOverlay.GOAL_COLOR : CompletionOverlay.PICK_COLOR);
			}
		}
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
