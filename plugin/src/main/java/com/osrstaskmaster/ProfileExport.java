package com.osrstaskmaster;

import com.google.gson.Gson;
import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.io.File;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import javax.inject.Inject;
import javax.inject.Singleton;
import javax.swing.SwingUtilities;
import net.runelite.api.Client;
import net.runelite.api.GameState;

/** The copy and paste route: the profile on the clipboard, and its saved file. Client thread. */
@Singleton
class ProfileExport
{
	@Inject private Client client;
	@Inject private Gson gson;
	@Inject private ScheduledExecutorService executor;
	@Inject private ProfileReader reader;

	private TaskMasterPanel panel;

	void bind(TaskMasterPanel panel)
	{
		this.panel = panel;
	}

	/** "Copy my profile": update the file, copy the profile for pasting on the website. Client thread. */
	void copyProfile()
	{
		Map<String, Object> snap = reader.snapshot();
		if (snap == null)
		{
			panel.setStatus(client.getGameState() == GameState.LOGGED_IN ? reader.notReadyText() : "Log in first, then copy your profile.", false);
			return;
		}
		String name = ProfileFiles.nameOf(snap);
		executor.execute(() ->
		{
			String json = gson.toJson(snap);
			ProfileFiles.write(json, name);
			SwingUtilities.invokeLater(() ->
			{
				try
				{
					Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(json), null);
					panel.setStatus("Copied at " + UploadService.now() + ". Open the website and press Ctrl+V.", true);
				}
				catch (IllegalStateException ex)
				{
					panel.setStatus("Couldn't use the clipboard. Use Show profile file and load that file on the website instead.", false);
				}
			});
		});
	}

	/**
	 * "Show profile file": tells the player where the file is and copies that folder's path. (It
	 * doesn't open the folder: RuneLite plugins can't use LinkBrowser.open.)
	 */
	void showFolder()
	{
		String path = new File(ProfileFiles.dir().getAbsolutePath()).getPath();
		SwingUtilities.invokeLater(() ->
		{
			try
			{
				Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(path), null);
				panel.setStatus("Your profile file is in " + path + " (path copied). Open it there, or load the file on the website.", true);
			}
			catch (IllegalStateException ex)
			{
				panel.setStatus("Your profile file is in " + path + ". Open it there, or load the file on the website.", true);
			}
		});
	}
}
