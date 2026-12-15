package com.osrstaskmaster;

import com.google.gson.Gson;
import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ScheduledExecutorService;
import javax.inject.Inject;
import javax.inject.Singleton;
import javax.swing.SwingUtilities;
import net.runelite.api.Client;
import net.runelite.api.GameState;
import net.runelite.client.util.Filepath;

/** The copy and paste route: the profile on the clipboard, and its saved file. Client thread. */
@Singleton
class ProfileExport
{
	@Inject private Client client;
	@Inject private Gson gson;
	@Inject private ScheduledExecutorService executor;
	@Inject private ProfileReader reader;
	@Inject private ProfileFiles files;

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
		String name = ProfileFiles.fileLabelOf(snap);
		executor.execute(() ->
		{
			String json = gson.toJson(snap);
			files.write(json, name);
			SwingUtilities.invokeLater(() ->
			{
				try
				{
					Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(json), null);
					panel.setStatus("Copied at " + UploadService.now() + ". Open the website and press Ctrl+V.", true);
				}
				catch (IllegalStateException ex)
				{
					panel.setStatus("Couldn't use the clipboard. Use Save profile as and load that file on the website instead.", false);
				}
			});
		});
	}

	/**
	 * "Save profile as...": the player picks where to save a copy of their profile (the chooser
	 * starts in the plugin's own folder, where the latest profile is kept up to date), to load on
	 * the website. RuneLite's {@link Filepath.Chooser} limits the plugin to the file they pick.
	 * Client thread.
	 */
	void saveAs()
	{
		Map<String, Object> snap = reader.snapshot();
		if (snap == null)
		{
			panel.setStatus(client.getGameState() == GameState.LOGGED_IN ? reader.notReadyText() : "Log in first, then save your profile.", false);
			return;
		}
		String name = ProfileFiles.fileLabelOf(snap);
		executor.execute(() ->
		{
			byte[] data = gson.toJson(snap).getBytes(StandardCharsets.UTF_8);
			SwingUtilities.invokeLater(() ->
			{
				Filepath.Chooser chooser = new Filepath.Chooser()
					.setIsSave()
					.setAcceptsFiles()
					.setDialogTitle("Save your OSRS TaskMaster profile")
					.addExtensionFilter("JSON files", "json")
					.setDefaultExtension("json")
					.setFileName(ProfileFiles.fileNameFor(name));
				if (files.dir() != null)
				{
					chooser.setCurrentDirectory(files.dir());
				}
				List<Filepath> picked = chooser.showDialog(panel);
				if (picked == null || picked.isEmpty())
				{
					return; // cancelled
				}
				Filepath target = picked.get(0);
				executor.execute(() ->
				{
					try
					{
						target.write(data);
						panel.setStatus("Saved to " + target + ". Load that file on the website.", true);
					}
					catch (IOException ex)
					{
						panel.setStatus("Couldn't save the file there: " + ex.getMessage(), false);
					}
				});
			});
		});
	}
}
