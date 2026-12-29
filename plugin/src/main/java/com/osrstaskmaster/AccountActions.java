package com.osrstaskmaster;

import java.awt.Toolkit;
import java.awt.datatransfer.StringSelection;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import javax.inject.Inject;
import javax.inject.Singleton;
import javax.swing.SwingUtilities;
import net.runelite.client.callback.ClientThread;
import net.runelite.client.util.LinkBrowser;
import okhttp3.Call;
import okhttp3.Callback;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;

/**
 * What the player does with their uploaded account from the panel: open the website on their
 * link, copy the share link, add a suggestion as a goal, reset their links, delete their data.
 * Client thread, except replies (they reach the plugin's state through {@link UploadService}).
 */
@Singleton
class AccountActions
{
	@Inject private ClientThread clientThread;
	@Inject private OkHttpClient httpClient;
	@Inject private TaskMasterConfig config;
	@Inject private UploadSettings settings;
	@Inject private UploadKeyStore keys;
	@Inject private UploadApi api;
	@Inject private UploadService upload;
	@Inject private ServerFollowUp followUp;

	private UploadView panel;

	void bind(UploadView panel)
	{
		this.panel = panel;
	}

	/**
	 * Make it a goal (right-click a row in Your next grinds): the service adds the goal the website
	 * saved with that suggestion, so it's exactly what the website's own button would add. Needs
	 * the edit token, which this plugin derives from the upload key like the owner's link does.
	 */
	void makeGoal(Picks.Pick pick)
	{
		String key = settings.autoUpload() ? keys.get(false) : null;
		if (key == null)
		{
			panel.setStatus("Turn on Automatic upload in the plugin settings and log in first.", false);
			return;
		}
		if (resetUnsettled())
		{
			return;
		}
		Request request;
		try
		{
			request = api.addGoal(key, pick.id);
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The upload server address isn't valid.", false);
			return;
		}
		panel.setStatus("Adding goal...", true);
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				panel.setStatus("Couldn't reach the upload server (" + settings.serverUrl() + "), so the goal wasn't added.", false);
			}

			@Override
			public void onResponse(Call call, Response response)
			{
				try (Response r = response)
				{
					Map<?, ?> reply = api.parse(r.body() == null ? "" : r.body().string());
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
	void copyShareLink()
	{
		String key = keys.get(false);
		if (!settings.autoUpload() || key == null)
		{
			panel.setStatus("Turn on Automatic upload in the plugin settings and log in first.", false);
			return;
		}
		if (resetUnsettled())
		{
			return;
		}
		String link = settings.websiteUrl() + "#id=" + UploadKeys.deriveId(key);
		SwingUtilities.invokeLater(() ->
		{
			try
			{
				copyToClipboard(link);
				panel.setStatus("Share link copied. Anyone with it can view your suggestions, but not change your goals.", true);
			}
			catch (IllegalStateException ex)
			{
				// Another program has the clipboard open for a moment.
				panel.setStatus("Couldn't use the clipboard, so the link wasn't copied. Try Copy share link again.", false);
			}
		});
	}

	/** Put text on the system clipboard; throws IllegalStateException while another program holds it (a seam for tests). */
	void copyToClipboard(String text)
	{
		Toolkit.getDefaultToolkit().getSystemClipboard().setContents(new StringSelection(text), null);
	}

	/**
	 * Reset my links: the server moves the profile, goals and picks to a new key, so every old
	 * link stops working (how a leaked owner link is revoked). The new key only becomes the account's
	 * once the server has confirmed ({@link ServerFollowUp}). Uploads wait meanwhile, so none can
	 * recreate the old profile.
	 */
	void resetLinks()
	{
		String oldKey = keys.get(false);
		if (!settings.autoUpload() || oldKey == null)
		{
			panel.setStatus("Nothing has been uploaded for this account, so there are no links to reset.", true);
			return;
		}
		if (resetUnsettled())
		{
			return;
		}
		if (upload.busy())
		{
			panel.setStatus("An upload is in progress. Try Reset my links again in a moment.", false);
			return;
		}
		panel.setStatus("Resetting your links...", true);
		// Kept for this account even if the player logs out or switches account before the reply comes.
		followUp.startReset(keys.profileKey(), oldKey);
	}

	/**
	 * Whether a link reset is still waiting for the server's answer: until then nobody knows which key,
	 * and so which links, are the right ones. Says so, and asks the server again.
	 */
	private boolean resetUnsettled()
	{
		if (keys.pending(keys.profileKey()) == null)
		{
			return false;
		}
		panel.setStatus("Your link reset is still waiting for the upload server. Try again in a moment.", false);
		followUp.now();
		return true;
	}

	/** Show my profile publicly was switched off: links given out still work, so offer to reset them. Only offered. */
	void offerReset()
	{
		if (settings.autoUpload() && !config.publicProfile() && keys.get(false) != null)
		{
			panel.offerReset();
		}
	}

	/** Delete uploaded data: removes it from the server, turns uploads off and retires the key. */
	void deleteUploadedData()
	{
		String key = keys.get(false);
		if (key == null)
		{
			panel.setStatus("Nothing has been uploaded for this account.", true);
			return;
		}
		if (resetUnsettled())
		{
			return;
		}
		Request request;
		try
		{
			request = api.delete(key);
		}
		catch (IllegalArgumentException ex)
		{
			panel.setStatus("The upload server address isn't valid.", false);
			return;
		}
		// An upload still on its way could arrive after the delete and recreate the profile under a
		// key this plugin is about to forget (so it could never be deleted from here). Wait for it,
		// and hold new uploads back until the delete is done.
		if (upload.busy())
		{
			panel.setStatus("An upload is in progress. Try Delete uploaded data again in a moment.", false);
			return;
		}
		String profileKey = keys.profileKey();
		upload.lock();
		httpClient.newCall(request).enqueue(new Callback()
		{
			@Override
			public void onFailure(Call call, IOException ex)
			{
				upload.unlock();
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
					settings.endTestUpload();
					settings.switchOffAutoUpload();
					// Switching uploads back on later mustn't put the name on the hiscores again.
					settings.switchOffHiscore();
					keys.set(profileKey, null);
					keys.setOffTold(profileKey, null);
					// Straight to the panel and the alerts: the setting may not have changed (a test
					// run has it off already), so no ConfigChanged would do it.
					clientThread.invokeLater(() ->
					{
						upload.forgetUploadedState();
						showUploadMode(); // the key is gone, so Delete my uploaded data goes too
					});
					panel.setStatus("Your uploaded profile and goals were deleted, and Automatic upload is off.", true);
				}
				finally
				{
					// Only now: uploads are off and the key is gone, so none can recreate the profile.
					upload.unlock();
				}
			}
		});
	}

	/** Open website: with Automatic upload on, opens your own live profile (with goal editing). */
	void openWebsite()
	{
		openWebsiteOn(null);
	}

	/** Open the website, on one suggestion if given (a row in the panel's list). */
	void openWebsiteOn(String pickId)
	{
		String site = settings.websiteUrl();
		String key = settings.autoUpload() ? keys.get(false) : null;
		if (key == null || resetUnsettled())
		{
			browse(site);
			return;
		}
		// Everything after # stays in the browser: it's never sent to the website's host.
		String link = site + "#id=" + UploadKeys.deriveId(key) + "&edit=" + UploadKeys.deriveEditToken(key);
		if (pickId != null)
		{
			link += "&focus=" + URLEncoder.encode(pickId, StandardCharsets.UTF_8).replace("+", "%20");
		}
		browse(link);
	}

	/** Open an address in the player's browser (a seam: tests record it instead). */
	void browse(String url)
	{
		LinkBrowser.browse(url);
	}

	/**
	 * The panel's upload parts: its upload buttons, list and help while Automatic upload is on,
	 * and Delete my uploaded data whenever this account has an upload key, so data uploaded
	 * before upload was switched off can still be deleted. Players who never used it don't see it.
	 * The hiscores line shows only with Automatic upload and Join the hiscores both on.
	 */
	void showUploadMode()
	{
		panel.setUploadEnabled(settings.autoUpload(), keys.get(false) != null);
		// Back to no score yet: the last one may be another account's, or from before leaving.
		panel.setHiscore(settings.autoUpload() && config.hiscore(), null);
	}
}
