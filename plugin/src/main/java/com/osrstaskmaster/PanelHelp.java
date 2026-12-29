package com.osrstaskmaster;

/** The help text at the bottom of the sidebar panel, one version per mode. */
final class PanelHelp
{
	private PanelHelp()
	{
	}

	static final String MANUAL = "<html><body style='width:145px'>"
		+ "<b>How to use</b><br>"
		+ "1. Click <b>Copy my profile</b>.<br>"
		+ "2. Click <b>Open website</b> and paste it there (Ctrl+V).<br>"
		+ "Do this again whenever you want fresh suggestions.<br><br>"
		// Until Automatic upload is live (TaskMasterConfig.UPLOAD_LIVE), don't send players to a
		// setting that can't work yet.
		+ (TaskMasterConfig.UPLOAD_LIVE
			? "<b>Skip the copy and paste:</b> switch on <b>Automatic upload</b> in this plugin's settings. "
				+ "Your suggestions then show up right here too.<br><br>"
			: "<b>Automatic upload</b> (no copy and paste, suggestions shown right here) isn't live yet. "
				+ "Testers can try it with <b>Local-TaskMaster Testing.bat</b>.<br><br>")
		+ "<b>For a complete profile</b><br>"
		+ "&bull; Open the <b>collection log</b> and click <b>Search</b> once to record every obtained item.<br>"
		+ "&bull; Kill counts are picked up from chat as you play, and from a boss's collection log page when you open it.<br><br>"
		+ "Your inventory and gear are never read, nor your bank unless you opt in (it needs Automatic upload). Your profile stays on this PC until you "
		+ "paste it somewhere; the website keeps it in your browser only."
		+ "</body></html>";

	static final String UPLOAD = "<html><body style='width:145px'>"
		+ "<b>Automatic upload is on</b><br>"
		+ "Your profile uploads on login and as you play. The list above comes from the website: "
		+ "open it now and then to refresh it. Click a suggestion to open it there.<br><br>"
		+ "<b>Copy share link</b> gives a view-only link for friends. Others can find you by name only "
		+ "if <b>Show my profile publicly</b> is on, or see your name if <b>Join the hiscores</b> is on (both in this plugin's settings).<br><br>"
		+ "<b>For a complete profile</b><br>"
		+ "&bull; Open the <b>collection log</b> and click <b>Search</b> once.<br>"
		+ "&bull; Kill counts are picked up from chat as you play, and from a boss's collection log page when you open it.<br><br>"
		+ "Uploads contain your levels, quests, diaries, combat achievements and collection log. "
		+ "Your inventory and gear are never read. Your bank is read only if you switched on <b>Include certain bank data within uploads</b>: just counts of named supply items."
		+ "</body></html>";
}
