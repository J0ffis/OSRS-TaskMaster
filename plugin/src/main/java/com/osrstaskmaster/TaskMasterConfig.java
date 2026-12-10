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
		description = "Refresh your profile on login and whenever your progress changes"
			+ " (and upload it, if Automatic upload is on).",
		position = 2
	)
	default boolean autoSync()
	{
		return true;
	}

	@Range(min = 1, max = 60)
	@ConfigItem(
		keyName = "minMinutesBetweenSyncs",
		name = "Min minutes between updates",
		description = "Automatic updates never happen more often than this.",
		position = 3
	)
	default int minMinutesBetweenSyncs()
	{
		return 5;
	}

	// Goal and suggestion alerts need the website's list, so they work with Automatic upload (or
	// Local-TaskMaster Testing.bat) only. Slayer task alerts need nothing but the game.
	@ConfigItem(
		keyName = "completionChat",
		name = "Chat message when done",
		description = "Say in the chat box when you finish a Slayer task, one of your goals or a suggestion"
			+ " from the panel (goals and suggestions need Automatic upload).",
		position = 4
	)
	default boolean completionChat()
	{
		return true;
	}

	@ConfigItem(
		keyName = "completionPopup",
		name = "Pop-up when done",
		description = "Show \"... completed!\" above your character when you finish a Slayer task, combat task,"
			+ " quest, diary, clue or level, get a collection log slot, or finish a goal or suggestion from the panel"
			+ " (goals and suggestions need Automatic upload).",
		position = 5
	)
	default boolean completionPopup()
	{
		return true;
	}

	// Wording and closed-by-default follow UPLOAD_LIVE (constant expressions, so they work here).
	@ConfigSection(
		name = UPLOAD_LIVE ? "Automatic upload" : "Automatic upload (not live yet)",
		description = UPLOAD_LIVE
			? "Optional: keep your profile on the OSRS TaskMaster server so the website is always up to date."
			: "The OSRS TaskMaster upload server isn't running yet, so leave this off and use Copy my profile."
				+ " To try Automatic upload, start TaskMaster with Local-TaskMaster Testing.bat instead (see TESTER-GUIDE.md).",
		position = 10,
		closedByDefault = !UPLOAD_LIVE
	)
	String uploadSection = "upload";

	@ConfigItem(
		keyName = "autoUpload",
		name = "Automatic upload",
		description = "Upload your profile to the OSRS TaskMaster server, so the website always shows your latest"
			+ " progress without copying and pasting. This sends your levels, quests, diaries, combat achievements,"
			+ " collection log, kill counts, Slayer tasks and kill pace (never your gear, and your bank only if you also switch on the bank option below). Off unless you switch it on."
			+ (UPLOAD_LIVE ? "" : " Not live yet: to try it, use Local-TaskMaster Testing.bat, which doesn't need this setting."),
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
		description = "Off by default. Needs Automatic upload. When on, opening your bank records how many of a fixed list of"
			+ " supply items you hold (food, potions, ammo, herbs, ores, bars, gems, planks, logs, potion secondaries and a few"
			+ " quest items) and uploads just those counts, so supply goals on the website can track themselves."
			+ " Nothing else from your bank is read or sent: no other items, no totals, no value, and nothing from your inventory"
			+ " or gear. Only you see the counts: never on a public profile or share link. Switching this (or Automatic upload)"
			+ " off deletes them, here and on the server.",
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
		description = "Let anyone look up your suggestions by your name on the website."
			+ " Off: only people you give your link to can see it."
			+ " Names aren't verified: the first account to claim a name keeps it, and a public page"
			+ " says it is uploaded by a player and unverified. Needs Automatic upload."
			+ " Switching it off hides your name, but anyone who already opened your page keeps their"
			+ " view-only link: use Reset my links to stop that.",
		section = uploadSection,
		position = 13
	)
	default boolean publicProfile()
	{
		return false;
	}
}
