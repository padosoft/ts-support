<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas;

use Padosoft\OpenApi\Data\OpenEnum;

final readonly class BookStatus extends OpenEnum
{
    public const AVAILABLE = 'available';

    public const LENT = 'lent';

    public static function known(): array
    {
        return [self::AVAILABLE, self::LENT];
    }
}
