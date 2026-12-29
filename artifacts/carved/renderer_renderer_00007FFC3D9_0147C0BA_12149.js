 wildcard expansion in the
        # same parent (e.g. Copy-Item -Path "dir\*" -Destination "dir\sub")
        # can include the destination among the resolved source paths.
        if ($Destination) {
            $resolvedFull = [System.IO.Path]::GetFullPath($resolved)
            $destFull     = [System.IO.Path]::GetFullPath($Destination)
            if ($resolvedFull -eq $destFull) { continue }
        }

        $resolvedIsDir = Test-Path -Path $resolved -PathType Container

        # When filters are active and the path is a directory, enumerate
        # matching children and send each individually.
        if ($resolvedIsDir -and $hasFilters) {
            $listParams = @{ LiteralPath = $resolved }
            if ($Filter)  { $listParams['Filter']  = $Filter }
            if ($Include) { $listParams['Include'] = $Include }
            if ($Exclude) { $listParams['Exclude'] = $Exclude }
            if ($Recurse) { $listParams['Recurse'] = $true }
            $items = @(Get-ChildItem @listParams)
            foreach ($item in $items) {
                $opParams = @{}
                if ($Destination) { $opParams['destination'] = $Destination }
                if ($Recurse) { $opParams['recurse'] = $true }
                if ($Force)   { $opParams['force']   = $true }
                $result = @(Send-FileOperation -Operation $Operation -Path $item.FullName -Params $opParams)
                if ($PassThru -and $result.Count -gt 0 -and $result[0].FullName) {
                    Get-Item -Path $result[0].FullName
                }
            }
            continue
        }

        # For non-directory items, apply filters client-side.  Wildcard
        # resolution may have expanded to files that don't match the filter.
        if (-not $resolvedIsDir -and $hasFilters) {
            $name = Split-Path $resolved -Leaf
            if ($Filter  -and -not ($name -like $Filter))  { continue }
            if ($Include -and -not ($Include | Where-Object { $name -like $_ })) { continue }
            if ($Exclude -and  ($Exclude | Where-Object { $name -like $_ }))     { continue }
        }

        $opParams = @{}
        if ($Destination) { $opParams['destination'] = $Destination }
        if ($Recurse) { $opParams['recurse'] = $true }
        if ($Force)   { $opParams['force']   = $true }
        $result = @(Send-FileOperation -Operation $Operation -Path $resolved -Params $opParams)
        if ($PassThru -and $result.Count -gt 0 -and $result[0].FullName) {
            Get-Item -Path $result[0].FullName
        }
    }
}

function New-FormatHexOutput {
    param(
        [Parameter(Mandatory)][string]$Label,
        [byte[]]$Bytes,
        [long]$Offset = 0,
        [long]$Count = [long]::MaxValue,
        [long]$DisplayOffset = $Offset
    )

    if ($Offset -lt 0) { throw 'Offset must be greater than or equal to zero.' }
    if ($Count -lt 0) { throw 'Count must be greater than or equal to zero.' }

    $safeBytes = if ($null -eq $Bytes) { [byte[]]@() } else { $Bytes }
    $start = $Offset
    if ($start -gt [long]$safeBytes.Length) { $start = [long]$safeBytes.Length }
    $available = [long]$safeBytes.Length - $start
    $length = $Count
    if ($length -gt $available) { $length = $available }

    ''
    "   Label: $Label"
    ''
    '          Offset Bytes                                           Ascii'
    '                 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F'
    '          ------ ----------------------------------------------- -----'

    $index = 0L
    while ($index -lt $length) {
        $rowLength = 16L
        if ($rowLength -gt ($length - $index)) { $rowLength = $length - $index }
        $hexText = ''
        $asciiText = ''
        for ($i = 0; $i -lt $rowLength; $i++) {
            $value = $safeBytes[$start + $index + $i]
            if ($i -gt 0) { $hexText += ' ' }
            $hexText += ('{0:X2}' -f $value)
            if ($value -ge 0x20 -and $value -le 0x7E) {
                $asciiText += [char]$value
            } else {
                $asciiText += '.'
            }
        }
        '{0:X16} {1,-47} {2}' -f ($DisplayOffset + $index), $hexText, $asciiText
        $index += $rowLength
    }
}

function Get-SplitPathPart {
    param(
        [Parameter(Mandatory)][string]$Path,
        [string]$Mode = 'Parent'
    )

    if ($Mode -eq 'IsAbsolute') {
        return ($Path -match '^[A-Za-z][A-Za-z0-9]*:')
    }

    if ($Mode -eq 'Qualifier') {
        if ($Path -match '^([^\\/]+:)') { return $Matches[1] }
        return ''
    }

    if ($Mode -eq 'NoQualifier') {
        if ($Path -match '^[^\\/]+:(.*)$') { return $Matches[1] }
        return $Path
    }

    $normalized = $Path
    if ($normalized.Length -gt 3) {
        $normalized = $normalized -replace '[\\/]+$', ''
    }

    $slashIndex = $normalized.LastIndexOf('\')
    $forwardSlashIndex = $normalized.LastIndexOf('/')
    if ($forwardSlashIndex -gt $slashIndex) { $slashIndex = $forwardSlashIndex }

    $leafValue = $normalized
    if ($slashIndex -ge 0 -and $slashIndex -lt ($normalized.Length - 1)) {
        $leafValue = $normalized.Substring($slashIndex + 1)
    } elseif ($slashIndex -eq ($normalized.Length - 1)) {
        $leafValue = ''
    }

    if ($Mode -eq 'Leaf') { return $leafValue }

    if ($Mode -eq 'LeafBase') {
        $dotIndex = $leafValue.LastIndexOf('.')
        if ($dotIndex -gt 0) { return $leafValue.Substring(0, $dotIndex) }
        return $leafValue
    }

    if ($Mode -eq 'Extension') {
        $dotIndex = $leafValue.LastIndexOf('.')
        if ($dotIndex -gt 0) { return $leafValue.Substring($dotIndex) }
        return ''
    }

    if ($slashIndex -lt 0) { return '' }
    if ($slashIndex -eq 2 -and $normalized -match '^[A-Za-z]:[\\/]') {
        return $normalized.Substring(0, 3)
    }
    return $normalized.Substring(0, $slashIndex)
}

function Get-SplitPathMode {
    param(
        [switch]$Parent,
        [switch]$Leaf,
        [switch]$LeafBase,
        [switch]$Extension,
        [switch]$Qualifier,
        [switch]$NoQualifier,
        [switch]$IsAbsolute
    )

    if ($Leaf) { return 'Leaf' }
    if ($LeafBase) { return 'LeafBase' }
    if ($Extension) { return 'Extension' }
    if ($Qualifier) { return 'Qualifier' }
    if ($NoQualifier) { return 'NoQualifier' }
    if ($IsAbsolute) { return 'IsAbsolute' }
    return 'Parent'
}

function ConvertTo-RelativeResolvedPath {
    param(
        [Parameter(Mandatory)][string]$Path,
        [string]$BasePath
    )

    if ([string]::IsNullOrEmpty($BasePath)) { $BasePath = $PWD.Path }
    $normalizedPath = ($Path -replace '/', '\')
    $normalizedBase = ($BasePath -replace '/', '\')
    if ($normalizedPath.Length -gt 3) { $normalizedPath = $normalizedPath.TrimEnd('\') }
    if ($normalizedBase.Length -gt 3) { $normalizedBase = $normalizedBase.TrimEnd('\') }

    if ($normalizedPath -match '^([A-Za-z]:)') { $pathDrive = $Matches[1].ToLower() } else { $pathDrive = '' }
    if ($normalizedBase -match '^([A-Za-z]:)') { $baseDrive = $Matches[1].ToLower() } else { $baseDrive = '' }
    if ($pathDrive -ne $baseDrive) { return $Path }

    $pathParts = @($normalizedPath -split '\\+' | Where-Object { $_ -ne '' })
    $baseParts = @($normalizedBase -split '\\+' | Where-Object { $_ -ne '' })
    $commonCount = 0
    while ($commonCount -lt $pathParts.Count -and
           $commonCount -lt $baseParts.Count -and
           $pathParts[$commonCount].ToLower() -eq $baseParts[$commonCount].ToLower()) {
        $commonCount++
    }

    $relativeParts = @()
    for ($baseIndex = $commonCount; $baseIndex -lt $baseParts.Count; $baseIndex++) {
        $relativeParts += '..'
    }
    for ($pathIndex = $commonCount; $pathIndex -lt $pathParts.Count; $pathIndex++) {
        $relativeParts += $pathParts[$pathIndex]
    }

    if ($relativeParts.Count -eq 0) { return '.' }
    $relativePath = $relativeParts -join '\'
    if ($relativeParts[0] -eq '..') { return $relativePath }
    return ".\$relativePath"
}

function ConvertTo-ResolvePathObject {
    param([Parameter(Mandatory)][string]$Path)
    return ConvertTo-PsObject @{
        Path         = $Path
        ProviderPath = $Path
        PSPath       = "Microsoft.PowerShell.Core\FileSystem::$Path"
        PSProvider   = 'Microsoft.PowerShell.Core\FileSystem'
    }
}

function Get-BrokerItemFullName {
    param(
        [Parameter(Mandatory)]$Item,
        [Parameter(Mandatory)][string]$ParentPath
    )

    if ($Item.FullName) { return $Item.FullName }
    if ($Item.Name) {
        return Microsoft.PowerShell.Management\Join-Path -Path $ParentPath -ChildPath $Item.Name
    }
    return ''
}

#endregion

#region Registry Operation Helpers

# All HKLM/HKCU registry paths are routed through the registry broker, which
# runs in the browser process (outside the LPAC sandbox) and can access
# registry keys that the sandbox blocks.
#
# Allowlist of registry prefixes routed through the broker.
#
# Paths on this list exit the sandbox and are handled by the browser-side
# registry broker (RegistryQueryBroker). Only add prefixes here for keys
# that the sandbox cannot access and that Copilot needs to read.
#
# Paths NOT on this list still execute -- they run inside the sandbox via
# native cmdlets (which may succeed or fail depending on sandbox policy).
#
# IMPORTANT: This list is duplicated in registry_query_broker.cc
# (kAllowedPrefixes) for defense-in-depth enforcement at the broker level.
# If you add or remove a prefix here, you MUST update kAllowedPrefixes too.
# Also review kBlockedSubkeyPrefixes in that file to ensure no sensitive
# subkeys under a new prefix need to be blocked from brokered access.
$script:BrokeredRegistryPrefixes = @(
    'HKCR:\'
    'HKCU:\Control Panel'
    'HKCU:\Printers'
    'HKCU:\Software\Microsoft\Bluetooth'
    'HKCU:\Software\Microsoft\ColorFiltering'
    'HKCU:\Software\Microsoft\Multimedia'
    'HKCU:\SOFTWARE\Microsoft\Office'
    'HKCU:\Software\Microsoft\Windows'
    'HKLM:\SOFTWARE\Microsoft\DirectX'
    'HKLM:\SOFTWARE\Microsoft\Windows'
    'HKLM:\SOFTWARE\Policies\Microsoft'
    'HKLM:\SYSTEM\CurrentControlSet\Control'
    'HKLM:\SYSTEM\CurrentControlSet\Enum'
    'HKLM:\SYSTEM\CurrentControlSet\Services'
)

function Test-IsBrokeredRegistryPath {
    <#
    .SYNOPSIS
        Returns $true if the path is a registry path that should be routed
        through the registry broker (i.e., matches the allowlist).
    #>
    param([string]$Path)
    if (-not (Test-IsRegistryPath $Path)) { return $false }
    $subkey = Convert-RegistryPathToSubkey $Path
    $normalized = $subkey.ToLower().Replace('/', '\').TrimEnd('\')
    foreach ($prefix in $script:BrokeredRegistryPrefixes) {
        $normalizedPrefix = (Convert-RegistryPathToSubkey $prefix).ToLower().Replace('/', '\').TrimEnd('\')
        if ($normalized -eq $normalizedPrefix -or $normalized.StartsWith("$normalizedPrefix\")) {
            return $true
        }
    }
    return $false
}

function Get-RegistryHiveInfo {
    <#
    .SYNOPSIS
        Returns a hashtable with subkey, hive, hiveFullName, and subkeyOnly
        for a brokered registry path.
    #>
    param([string]$Path)
    $subkey = Convert-RegistryPathToSubkey $Path
    $hive = Get-RegistryHive $Path
    $hiveFullName = switch ($hive) {
        'HKLM' { 'HKEY_LOCAL_MACHINE' }
        'HKCU' { 'HKEY_CURRENT_USER' }
        'HKCR' { 'HKEY_CLASSES_ROOT' }
    }
    $subkeyOnly = $subkey.Substring($hive.Length + 1)
    return @{
        Subkey       = $subkey
        Hive         = $hive
        HiveFullName = $hiveFullName
        SubkeyOnly   = $subkeyOnly
    }
}

function ConvertTo-RegistryPSObject {
    <#
    .SYNOPSIS
        Converts broker registry values into a PSObject matching the native
        Get-Item / Get-ItemProperty output format (flat properties + PS*
        metadata).
    #>
    param(
        [array]$Values,
        [string]$HiveFullName,
        [string]$SubkeyOnly,
        [string]$Hive
    )
    $props = [ordered]@{}
    foreach ($entry in $Values) {
        $vName = $entry.name
        $vData = $entry.data
        # Use $null check instead of truthiness 