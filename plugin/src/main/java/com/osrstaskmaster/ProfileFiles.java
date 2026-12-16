package com.osrstaskmaster;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.StandardCopyOption;
import java.util.Map;
import javax.inject.Singleton;
import lombok.extern.slf4j.Slf4j;
import net.runelite.client.util.Filepath;

/**
 * The profile the player can load on the website by hand: one JSON file per account in the
 * plugin's own folder (RuneLite's {@code Plugin.getPluginDirectory()}), plus any copy the player
 * saves elsewhere with the file chooser. (What the plugin remembers between sessions is not here:
 * that is {@link ProgressStore}, in RuneLite's own config.) The file is a few hundred KB, which is
 * why it is a file and not a config value. All file access goes through RuneLite's
 * {@link Filepath}, which can't leave the folder it was given.
 */
@Slf4j
@Singleton
class ProfileFiles
{
	private volatile Filepath dir;

	/** The plugin's folder, from the plugin when it starts. Null (nothing is saved) if RuneLite couldn't make it. */
	void init(Filepath pluginDirectory)
	{
		this.dir = pluginDirectory;
	}

	/** Where the profile files are kept, or null. */
	Filepath dir()
	{
		return dir;
	}

	/** The player's name in a profile (null if it has none). */
	static String nameOf(Map<String, Object> snap)
	{
		Object player = snap.get("player");
		Object name = player instanceof Map ? ((Map<?, ?>) player).get("name") : null;
		return name instanceof String ? (String) name : null;
	}

	/**
	 * What the profile's file is named after: the player's name, plus " league" for a league
	 * account, which shares its name with the main account and must not overwrite its file.
	 */
	static String fileLabelOf(Map<String, Object> snap)
	{
		String name = nameOf(snap);
		return name != null && LeagueInfo.isLeague(snap) ? name + " league" : name;
	}

	/** The file name for a player's profile: letters, digits, space, _ and - only. */
	static String fileNameFor(String name)
	{
		return (name == null ? "profile" : name.replaceAll("[^A-Za-z0-9 _-]", "_")) + ".json";
	}

	/**
	 * Saves the profile to the plugin folder as <name>.json. Runs on the executor, never the
	 * client thread. The name comes from the profile, so this also works after logging out.
	 */
	void write(String json, String name)
	{
		Filepath folder = dir;
		if (folder == null)
		{
			return;
		}
		try
		{
			writeAtomically(folder, fileNameFor(name), json.getBytes(StandardCharsets.UTF_8));
		}
		catch (IOException ex)
		{
			log.warn("OSRS TaskMaster: could not save the profile file", ex);
		}
	}

	/**
	 * Writes a file so that it's always either the old version or the new one, never half of
	 * one (RuneLite closing mid-write, a full disk, the website reading it meanwhile): the bytes
	 * go to a temp file in the same folder, which then replaces it in one move.
	 */
	static void writeAtomically(Filepath folder, String fileName, byte[] data) throws IOException
	{
		Filepath target = folder.joinSegment(fileName);
		Filepath tmp = folder.createTempFile(fileName, ".tmp");
		try
		{
			tmp.write(data);
			try
			{
				tmp.moveTo(target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
			}
			catch (AtomicMoveNotSupportedException ex)
			{
				tmp.moveTo(target, StandardCopyOption.REPLACE_EXISTING);
			}
		}
		finally
		{
			tmp.deleteIfExists(); // only still there if something failed
		}
	}
}
