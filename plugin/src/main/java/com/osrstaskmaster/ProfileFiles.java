package com.osrstaskmaster;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import net.runelite.client.RuneLite;

/**
 * The profile the player can load on the website by hand: one JSON file per account in
 * .runelite/osrs-taskmaster/. (What the plugin remembers between sessions is not here: that is
 * {@link ProgressStore}, in RuneLite's own config.) The file is a few hundred KB, which is why it
 * is a file and not a config value.
 */
@Slf4j
final class ProfileFiles
{
	private ProfileFiles()
	{
	}

	static File dir()
	{
		return new File(RuneLite.RUNELITE_DIR, "osrs-taskmaster");
	}

	/** The player's name in a profile (null if it has none). */
	static String nameOf(Map<String, Object> snap)
	{
		Object player = snap.get("player");
		Object name = player instanceof Map ? ((Map<?, ?>) player).get("name") : null;
		return name instanceof String ? (String) name : null;
	}

	/**
	 * Saves the profile to .runelite/osrs-taskmaster/<name>.json. Runs on the executor, never the
	 * client thread. The name comes from the profile, so this also works after logging out.
	 */
	static void write(String json, String name)
	{
		String file = (name == null ? "profile" : name.replaceAll("[^A-Za-z0-9 _-]", "_")) + ".json";
		try
		{
			File dir = dir();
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
}
