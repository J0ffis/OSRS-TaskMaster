package com.osrstaskmaster;

import net.runelite.client.config.Config;
import net.runelite.client.config.ConfigGroup;
import net.runelite.client.config.ConfigItem;
import net.runelite.client.config.ConfigSection;
import net.runelite.client.config.Range;

/**
 * Plugin settings shown under Configuration &gt; OSRS TaskMaster. Automatic upload to the
 * OSRS TaskMaster service ({@code sync/}) is off by default; copy and paste never sends anything.
 */
@ConfigGroup(TaskMasterConfig.GROUP)
public interface TaskMasterConfig extends Config
{
	String GROUP = "osrstaskmaster";
	/** The website the panel opens and links to. Fixed, like the upload service (not a setting). */
	String DEFAULT_WEBSITE = "https://tasks.taskmasterhq.app/";
	/** The OSRS TaskMaster upload service (sync/ in the project). Set when it's deployed. */
	String DEFAULT_UPLOAD_SERVER = "https://sync.taskmasterhq.app";

	/**
	 * The go-live switch for Automatic upload, shared with UPLOAD_LIVE in web/config.js. Flip both
	 * with scripts\Set-UploadLive.ps1 (tests/upload-switch.test.mjs fails if they differ). While
	 * false, the upload settings are closed and marked "not live yet", and the panel points testers
	 * to Local-TaskMaster Testing.bat: switching it on here would upload to a server that isn't running.
	 * Local-TaskMaster Testing.bat turns uploading on for its run whatever this says.
	 */
	boolean UPLOAD_LIVE = true;

	@ConfigItem(
		keyName = "autoSync",
		name = "Keep profile up to date",
		description = "Refresh your profile on login and when your<br>"
			+ "progress changes. Uploads it too if Automatic<br>"
			+ "upload is on.",
		position = 2
	)
	default boolean autoSync()
	{
		return true;
	}

	@Range(min = 5, max = 60)
	@ConfigItem(
		keyName = "minMinutesBetweenSyncs",
		name = "Min minutes between updates",
		description = "Levels, quests, diaries and other milestones<br>"
			+ "update at most this often. Routine progress (kill<br>"
			+ "counts, Slayer progress, bank counts) waits three<br>"
			+ "times as long, up to an hour. Logging out or<br>"
			+ "hopping sends whatever is waiting.",
		position = 3
	)
	default int minMinutesBetweenSyncs()
	{
		return 10;
	}

	// Goal and suggestion alerts need the website's list, so they work with Automatic upload (or
	// Local-TaskMaster Testing.bat) only. Slayer task alerts need nothing but the game.
	@ConfigItem(
		keyName = "completionChat",
		name = "Chat message when done",
		description = "Chat message when you finish a Slayer task, goal<br>"
			+ "or suggestion. Goals and suggestions need<br>"
			+ "Automatic upload.",
		position = 4
	)
	default boolean completionChat()
	{
		return true;
	}

	@ConfigItem(
		keyName = "completionPopup",
		name = "Pop-up when done",
		description = "Pop-up over your character when you finish a<br>"
			+ "task, quest, diary, clue, level, collection log<br>"
			+ "slot, goal or suggestion. Goals and suggestions<br>"
			+ "need Automatic upload.",
		position = 5
	)
	default boolean completionPopup()
	{
		return true;
	}

	@ConfigItem(
		keyName = "routeOverlay",
		name = "Show route on screen",
		description = "Shows the next steps of the route you pinned on<br>"
			+ "the website in a box on the game screen. Needs<br>"
			+ "Automatic upload. Drag it with Alt to move it.",
		position = 6
	)
	default boolean routeOverlay()
	{
		return false;
	}

	@ConfigItem(
		keyName = "uploadChat",
		name = "Chat message when upload is queued",
		description = "Chat message when the upload service is busy and<br>"
			+ "your upload is queued, and when it goes through.<br>"
			+ "Needs Automatic upload.",
		position = 8
	)
	default boolean uploadChat()
	{
		return true;
	}

	@Range(min = 1, max = 6)
	@ConfigItem(
		keyName = "routeOverlaySteps",
		name = "Route steps on screen",
		description = "How many steps of the route to show.",
		position = 7
	)
	default int routeOverlaySteps()
	{
		return 3;
	}

	@Range(min = 1, max = 100)
	@ConfigItem(
		keyName = "leagueXpMultiplier",
		name = "League XP multiplier",
		description = "Only used on a league account. Your league's<br>"
			+ "XP multiplier (e.g. 5 for 5x), so training times on<br>"
			+ "the website are shortened to match. TaskMaster can't<br>"
			+ "read it from the game: set it to the value shown in<br>"
			+ "your league and update it as it changes. 1 = none.",
		position = 9
	)
	default int leagueXpMultiplier()
	{
		return 1;
	}

	// Wording and closed-by-default follow UPLOAD_LIVE (constant expressions, so they work here).
	@ConfigSection(
		name = UPLOAD_LIVE ? "Automatic upload" : "Automatic upload (not live yet)",
		description = UPLOAD_LIVE
			? "Optional: keep the website up to date<br>with your profile."
			: "Not live yet: use Copy my profile, or<br>Local-TaskMaster Testing.bat to try it.",
		position = 10,
		closedByDefault = !UPLOAD_LIVE
	)
	String uploadSection = "upload";

	@ConfigItem(
		keyName = "autoUpload",
		name = "Automatic upload",
		description = "Uploads your character name, account type, levels,<br>"
			+ "quests, diaries, combat tasks, collection log,<br>"
			+ "kill counts, Slayer tasks, kill pace, league<br>"
			+ "details, league trophies, goals you add and an<br>"
			+ "upload key to the TaskMaster server, so the<br>"
			+ "website stays up to date.<br>"
			+ "Never your gear. Bank only if you enable the<br>"
			+ "option below. Off by default. Turning it off takes<br>"
			+ "your public page down and deletes bank counts;<br>"
			+ "private links and your hiscores entry stay. The<br>"
			+ "rest is deleted after 3 months without an upload."
			+ (UPLOAD_LIVE ? "" : "<br>Not live yet: use Local-TaskMaster Testing.bat."),
		// RuneLite's required wording for a setting that turns on a third-party server.
		warning = "This feature submits your IP address to a 3rd-party server not controlled or verified by RuneLite developers",
		section = uploadSection,
		position = 11
	)
	default boolean autoUpload()
	{
		return false;
	}

	@ConfigItem(
		keyName = "includeBankData",
		name = "Include certain bank data within uploads",
		description = "Needs Automatic upload. When you open your bank,<br>"
			+ "uploads counts of supply items only (food,<br>"
			+ "potions (incl. potion storage), ammo, herbs, ores,<br>"
			+ "bars, gems, planks, logs, secondaries, quest items)<br>"
			+ "for supply goals. Nothing else is read: no other<br>"
			+ "items, totals or value. Only you can see them.<br>"
			+ "Turning this or Automatic upload off deletes them.",
		section = uploadSection,
		position = 12
	)
	default boolean includeBankData()
	{
		return false;
	}

	@ConfigItem(
		keyName = "publicProfile",
		name = "Show my profile publicly",
		description = "Lets anyone look you up by name on the website.<br>"
			+ "Off: only people with your link can see it, and<br>"
			+ "you're offered Reset my links to stop links already<br>"
			+ "shared. Names aren't verified. Needs Automatic<br>"
			+ "upload: turning that off takes the page down too.<br>"
			+ "Also sends a one-way tag of your account hash.",
		section = uploadSection,
		position = 13
	)
	default boolean publicProfile()
	{
		return false;
	}

	@ConfigItem(
		keyName = "hiscore",
		name = "Join the hiscores",
		description = "Shows your name, points and tasks done to<br>"
			+ "everyone on the website: tasks finished after<br>"
			+ "you join, and an all-time total that adds the<br>"
			+ "quests, diaries, combat tasks and collection log<br>"
			+ "ranks from before. Needs Automatic upload to<br>"
			+ "join and to count tasks. Turning that off keeps<br>"
			+ "your name here, without a link to your profile.<br>"
			+ "Turn this off and your name comes off; your<br>"
			+ "points are kept in case you come back.<br>"
			+ "Also sends a one-way tag of your account hash.",
		section = uploadSection,
		position = 14
	)
	default boolean hiscore()
	{
		return false;
	}
}
